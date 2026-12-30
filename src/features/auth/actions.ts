"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/features/auth/session-gate-pure";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { getSupabaseServer } from "@/lib/supabase/server";
import { passwordRecoveryRedirectUrl } from "@/lib/auth/email-link-origin";
import { currentPlatform, openLanding, resolveLanding } from "./landing";
import { wrongPlatformMessage, type LandingDecision } from "./landing-pure";
import { PLATFORM_HOME, RECOVERY_PLATFORM_COOKIE, ROOT_DOMAIN } from "@/lib/platform-hosts";
import {
  getProductsEnabledForCurrentUser,
  landingPathFor,
} from "@/features/auth/products-access";
import {
  checkLoginThrottle,
  recordLoginAttempt,
} from "@/features/security-baseline/login-throttle";

export type AuthResult =
  | { ok: true }
  | { ok: false; error: string };

const credSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  /** SEC-1 — where to return after sign-in (validated by safeNextPath). */
  next: z.string().max(2048).optional(),
});

/**
 * LOGIN-THROTTLE-1 — best-effort resolve the app_user id for a sign-in
 * email so the recorded login attempt can be org-stamped (recordLoginAttempt
 * derives the org from this id). Case-insensitive match on the existing
 * lower(email) index. Returns null for an unknown email (a legitimately
 * NULL pre-auth attempt) or when the DB is unconfigured — never throws.
 */
async function resolveAppUserIdByEmail(
  email: string,
): Promise<string | null> {
  try {
    const { getDb } = await import("@/lib/db/client");
    const { appUsers } = await import("@/lib/db/schema/identity");
    const { sql } = await import("drizzle-orm");
    const db = getDb();
    if (!db) return null;
    const normalized = email.trim().toLowerCase();
    const [row] = await db
      .select({ id: appUsers.id })
      .from(appUsers)
      .where(sql`lower(${appUsers.email}) = ${normalized}`)
      .limit(1);
    return row?.id ?? null;
  } catch {
    return null;
  }
}

export async function signInAction(
  _prev: AuthResult | null,
  formData: FormData,
): Promise<AuthResult> {
  const parsed = credSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid email and password (min 8 chars)." };
  }

  const supabase = await getSupabaseServer();
  if (!supabase) {
    return {
      ok: false,
      error:
        "Supabase auth is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to .env.local, or use a demo quick-link below.",
    };
  }

  // LOGIN-THROTTLE-1 — brute-force protection. Resolve the request IP/UA
  // (same extraction as security-events / audit), then gate the password
  // call behind the per-email / per-IP throttle. checkLoginThrottle is a
  // no-op (allowed:true) when LOGIN_THROTTLE_ENABLED is off or the DB is
  // unconfigured, so the legitimate path is unchanged. recordLoginAttempt
  // (below) persists every attempt + writes the lock-until once the
  // threshold is crossed.
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const userAgent = h.get("user-agent") ?? null;

  const throttle = await checkLoginThrottle({ email: parsed.data.email, ip });
  if (!throttle.allowed) {
    // Don't even attempt the password — record the blocked attempt so the
    // lock keeps extending under a sustained attack, then reject.
    await recordLoginAttempt({
      email: parsed.data.email,
      ip,
      userAgent,
      succeeded: false,
      failureReason: throttle.reason,
      appUserId: await resolveAppUserIdByEmail(parsed.data.email),
    });
    const minutes = Math.max(1, Math.ceil(throttle.retryAfterSeconds / 60));
    return {
      ok: false,
      error: `Too many failed sign-in attempts. Please wait about ${minutes} minute${
        minutes === 1 ? "" : "s"
      } and try again.`,
    };
  }

  const { data: signInData, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error) {
    // Record the failure (resolves + stamps org from the email when it maps
    // to a known app_user) and surface the provider message. The recorded
    // failure feeds the throttle counter above on the next attempt.
    await recordLoginAttempt({
      email: parsed.data.email,
      ip,
      userAgent,
      succeeded: false,
      failureReason: "invalid_credentials",
      appUserId: await resolveAppUserIdByEmail(parsed.data.email),
    });
    return { ok: false, error: error.message };
  }

  // Successful password auth — record the success (org-stamped via the
  // resolved app_user). MFA enforcement (below) is a separate gate.
  await recordLoginAttempt({
    email: parsed.data.email,
    ip,
    userAgent,
    succeeded: true,
    appUserId: await resolveAppUserIdByEmail(parsed.data.email),
  });

  // Each address opens one platform only. An account of another platform is
  // signed out again and told where to go. A failed lookup lets the person in;
  // the layouts check access again.
  const platform = await currentPlatform();
  let landing: LandingDecision = { kind: "unknown" };
  try {
    landing = await resolveLanding(platform);
  } catch (err) {
    console.error("[sign-in] landing lookup failed", err);
  }
  if (platform && landing.kind === "elsewhere") {
    await supabase.auth.signOut({ scope: "local" });
    return { ok: false, error: wrongPlatformMessage(platform, landing.homes) };
  }

  // MFA-ENFORCE-1 — if this user has a VERIFIED MFA factor, gate app
  // access behind a second-factor challenge. We resolve the app_users
  // row for the just-authenticated session, check getMfaStatus, and —
  // ONLY when a verified factor exists — stamp the unforgeable
  // `mfa_pending` marker (HMAC-signed, user-bound, 10-min TTL) and
  // redirect to /login/mfa. The dashboard / development-os layouts gate
  // on this marker so no product surface renders until it's cleared.
  //
  // CRITICAL: a user with NO verified factor takes the exact prior path
  // below — no marker, no challenge, no behaviour change. The status
  // lookup is fail-open: any error here must not block a legitimate
  // sign-in (and never sets a marker), so we swallow it.
  try {
    const authUserId = signInData.user?.id;
    if (authUserId) {
      const { getDb } = await import("@/lib/db/client");
      const { appUsers } = await import("@/lib/db/schema/identity");
      const { eq } = await import("drizzle-orm");
      const db = getDb();
      if (db) {
        // Stage 3 — a login may have one row per company. If ANY of them
        // has a verified factor, the challenge runs for that row: make its
        // company the active one and mint the marker for it. The layout
        // gate blocks every membership while the marker is pending.
        const memberships = await db
          .select({ id: appUsers.id, organizationId: appUsers.organizationId })
          .from(appUsers)
          .where(eq(appUsers.authUserId, authUserId));
        const { getMfaStatus } = await import(
          "@/features/security-baseline/mfa-services"
        );
        for (const appUser of memberships) {
          const status = await getMfaStatus(appUser.id);
          if (status.verified) {
            const { setMfaPendingMarker } = await import(
              "@/features/security-baseline/mfa-pending-marker"
            );
            const { setActiveOrgCookie } = await import("./active-membership");
            await setActiveOrgCookie(appUser.organizationId);
            await setMfaPendingMarker(appUser.id);
            redirect("/login/mfa");
          }
        }
      }
    }
  } catch (err) {
    // `redirect()` throws a control-flow signal — never swallow it.
    if (isRedirectError(err)) throw err;
    // Any real failure (DB hiccup, status lookup) falls open: continue to
    // the normal landing WITHOUT a marker. We never lock a user out on an
    // infrastructure error in the MFA path.
  }

  // SEC-1 — the auth wall sends visitors to /login?next=<path>; return them
  // there (same-origin paths only). Portal accounts go back only to their own
  // portal, everyone else to the home of this platform.
  const nextPath = safeNextPath(parsed.data.next);
  let landingPath = nextPath ?? (platform ? PLATFORM_HOME[platform] : "/dashboard");
  if (landing.kind === "here") {
    landingPath = await openLanding(landing.home, nextPath);
    if (landing.home.kind === "buyer") await stampBuyerPortalLogin();
  } else if (!nextPath && !platform) {
    try {
      landingPath = landingPathFor(await getProductsEnabledForCurrentUser());
    } catch {
      // Keep /dashboard; the layout guard sorts it out.
    }
  }

  revalidatePath(landingPath.split("?")[0] || "/");
  redirect(landingPath);
}

export async function signOutAction(): Promise<void> {
  const supabase = await getSupabaseServer();
  if (supabase) {
    // Only this address: other platforms keep their own session.
    await supabase.auth.signOut({ scope: "local" });
  }
  revalidatePath("/");
  redirect("/login");
}

// ============================================================================
// Password recovery (forgot / reset)
// ============================================================================

const forgotSchema = z.object({ email: z.string().email() });

/**
 * Forgot-password step 1 — email the user a recovery link.
 *
 * Always returns `{ ok: true }` on a well-formed email even if no account
 * matches, to avoid leaking which addresses are registered (enumeration).
 * The link lands on `/auth/confirm`, which exchanges the recovery
 * token/code for a session and then forwards to `/reset-password`.
 */
export async function requestPasswordResetAction(
  _prev: AuthResult | null,
  formData: FormData,
): Promise<AuthResult> {
  const parsed = forgotSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Enter a valid email address." };
  }

  const supabase = await getSupabaseServer();
  if (!supabase) {
    return {
      ok: false,
      error:
        "Supabase auth is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to the environment.",
    };
  }

  // The recovery email's redirect target. `/auth/confirm` handles both the
  // PKCE `code` (default Supabase template) and the `token_hash` OTP
  // (cross-device template — see that route's header for the email-template
  // snippet) before forwarding to `next`.
  //
  // The link opens the shared app address; remember which platform asked, so
  // the middleware can hand it back (see RECOVERY_PLATFORM_COOKIE).
  const platform = await currentPlatform();
  if (platform && process.env.VERCEL_ENV === "production") {
    (await cookies()).set(RECOVERY_PLATFORM_COOKIE, platform, {
      domain: `.${ROOT_DOMAIN}`,
      path: "/",
      maxAge: 60 * 60,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
  }
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: await passwordRecoveryRedirectUrl(),
  });

  // Generic success regardless of whether the address exists.
  return { ok: true };
}

const resetSchema = z
  .object({
    password: z.string().min(12, "Password must be at least 12 characters."),
    confirmPassword: z.string(),
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Passwords do not match.",
        path: ["confirmPassword"],
      });
    }
  });

/**
 * Forgot-password step 2 — set a new password.
 *
 * Requires the recovery session established by `/auth/confirm`. On success
 * we sign the user out and bounce to `/login?reset=1` so they sign in fresh
 * with the new password (confirms it works and avoids relying on the
 * limited-scope recovery session).
 */
export async function updatePasswordAction(
  _prev: AuthResult | null,
  formData: FormData,
): Promise<AuthResult> {
  const parsed = resetSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Enter a valid new password.",
    };
  }

  const supabase = await getSupabaseServer();
  if (!supabase) {
    return { ok: false, error: "Supabase auth is not configured." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      error:
        "Your reset link is invalid or has expired. Request a new one from the forgot-password page.",
    };
  }

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  if (error) return { ok: false, error: error.message };

  // Stage 2 — clear the first-login flag set on temporary-password logins
  // (app_metadata is service-role-only, hence the admin client).
  if (user.app_metadata?.must_change_password === true) {
    const { getSupabaseAdmin } = await import("@/lib/supabase/admin");
    const admin = getSupabaseAdmin();
    if (admin) {
      await admin.auth.admin.updateUserById(user.id, {
        app_metadata: { must_change_password: false },
      });
    }
  }

  await supabase.auth.signOut();
  redirect("/login?reset=1");
}

/** Stamp the buyer's first/last portal login. Never blocks sign-in. */
async function stampBuyerPortalLogin(): Promise<void> {
  try {
    const { getBuyerSession } = await import("@/lib/buyer-portal/session");
    const buyer = await getBuyerSession();
    const { getDb } = await import("@/lib/db/client");
    const { buyers } = await import("@/lib/db/schema/buyers");
    const { and, eq, sql } = await import("drizzle-orm");
    const db = getDb();
    if (!db || !buyer) return;
    await db
      .update(buyers)
      .set({
        portalLastLoginAt: new Date(),
        portalFirstLoginAt: sql`coalesce(${buyers.portalFirstLoginAt}, now())`,
      })
      .where(and(eq(buyers.id, buyer.buyerId), eq(buyers.organizationId, buyer.organizationId)));
  } catch {
    // Login stamps are informational.
  }
}
