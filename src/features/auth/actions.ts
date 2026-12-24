"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/features/auth/session-gate-pure";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getSupabaseServer } from "@/lib/supabase/server";
import { passwordRecoveryRedirectUrl } from "@/lib/auth/email-link-origin";
import { getCurrentAppUser } from "./current-user";
import { resolveLandingPageForUserId } from "@/lib/development/server/roles/landing-resolver";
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
  /**
   * Sprint 2 — optional product hint stamped by the login page when the
   * request arrives on a product subdomain. Bounds the post-login
   * redirect to a path that's reachable on that subdomain.
   */
  product: z
    .enum(["management", "development", "subscription", "platform"])
    .optional(),
  /** SEC-1 — where to return after sign-in (validated by safeNextPath). */
  next: z.string().max(2048).optional(),
});

/**
 * Sprint 2 — preferred landing path per product subdomain. Returned
 * when the login form carries a product hint, overriding the
 * Stage-10.H products_enabled lookup. Each path is within that
 * subdomain's allowedPrefixes (see src/middleware.ts), so the
 * post-login redirect never bounces off the subdomain gate.
 *
 * Platform is special: the (platform-app) layout enforces super_admin
 * on /platform, so we send everyone there and let the layout reject
 * non-platform users (it will redirect them to /no-product-access).
 */
const PRODUCT_LANDING: Record<
  "management" | "development" | "subscription" | "platform",
  string
> = {
  management: "/dashboard",
  development: "/development-os",
  subscription: "/pricing",
  platform: "/platform",
};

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

  // Sprint 2 — when the user signed in on a product subdomain, prefer
  // that product's canonical landing. Otherwise fall back to the
  // Stage-10.H products_enabled-driven landing (single-product orgs go
  // to their product, dual-product orgs to /dashboard, zero-product
  // orgs to /no-product-access).
  let landingPath: string;
  const nextPath = safeNextPath(parsed.data.next);
  if (nextPath) {
    // SEC-1 — the auth wall sends visitors to /login?next=<path>; return
    // them there (same-origin paths only). The destination layout still
    // enforces product access, so this cannot widen anyone's reach.
    landingPath = nextPath;
  } else if (await isPortalOnlyInvestor()) {
    // PROD-3 — investors are not staff; /dashboard would only bounce them
    // to /no-product-access. Send them to their portal.
    landingPath = "/investor-portal";
  } else if (await isPortalOnlyBuyer()) {
    // Buyers are not staff either: send them to the Buyer Portal.
    landingPath = "/buyer-portal/dashboard";
  } else if (parsed.data.product) {
    landingPath = PRODUCT_LANDING[parsed.data.product];
  } else {
    landingPath = "/dashboard";
    try {
      const products = await getProductsEnabledForCurrentUser();
      landingPath = landingPathFor(products);
    } catch {
      // Lookup failure shouldn't block sign-in — fall back to /dashboard
      // and let the layout-level enforceProductAccess() guard sort it out.
    }
  }

  if (landingPath === "/development-os") {
    // Development OS staff start in the cabinet of their role.
    try {
      const me = await getCurrentAppUser();
      if (me) landingPath = await resolveLandingPageForUserId(me.id, landingPath);
    } catch {
      // Keep the command center.
    }
  }

  revalidatePath(landingPath.split("?")[0] || "/");
  redirect(landingPath);
}

export async function signOutAction(): Promise<void> {
  const supabase = await getSupabaseServer();
  if (supabase) {
    await supabase.auth.signOut();
  }
  revalidatePath("/");
  redirect("/login");
}

// ============================================================================
// Password recovery (forgot / reset)
// ============================================================================

const forgotSchema = z.object({ email: z.string().email() });

/** Resolve the public origin of the current request so the recovery
 *  email links back to the same host the user is signing in from
 *  (works across the management/development/subscription subdomains). */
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

/**
 * Signed-in user resolves to a buyer with portal access and holds no staff
 * role. Also stamps the buyer's first/last portal login (best-effort).
 */
async function isPortalOnlyBuyer(): Promise<boolean> {
  try {
    const { getBuyerSession } = await import("@/lib/buyer-portal/session");
    const buyer = await getBuyerSession();
    if (!buyer) return false;
    const { currentUserIsStaff } = await import("@/features/auth/products-access");
    if (await currentUserIsStaff()) return false;
    try {
      const { getDb } = await import("@/lib/db/client");
      const { buyers } = await import("@/lib/db/schema/buyers");
      const { and, eq, sql } = await import("drizzle-orm");
      const db = getDb();
      if (db) {
        await db
          .update(buyers)
          .set({
            portalLastLoginAt: new Date(),
            portalFirstLoginAt: sql`coalesce(${buyers.portalFirstLoginAt}, now())`,
          })
          .where(
            and(
              eq(buyers.id, buyer.buyerId),
              eq(buyers.organizationId, buyer.organizationId),
            ),
          );
      }
    } catch {
      // Login stamps are informational; never block sign-in on them.
    }
    return true;
  } catch {
    return false;
  }
}

/** PROD-3 — signed-in user resolves to an investor and holds no staff role. */
async function isPortalOnlyInvestor(): Promise<boolean> {
  try {
    const { getInvestorSession } = await import("@/lib/investor-portal/session");
    if (!(await getInvestorSession())) return false;
    const { currentUserIsStaff } = await import("@/features/auth/products-access");
    return !(await currentUserIsStaff());
  } catch {
    return false;
  }
}
