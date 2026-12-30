/**
 * Stage 10.6.E.2.5 — Platform Admin OS server actions.
 *
 * Per-org admin actions invoked from /platform/[orgCode]:
 *   - extendTrialAction       — push trialEndsAt forward by N days
 *   - markAsCompAction        — set isInternalComp = true
 *   - cancelSubscriptionAction — transition status to "cancelling"
 *
 * Plus read-only impersonation (Stage 10.7 Phase 4 #6):
 *   - startImpersonationAction — session row + signed cookie + audit
 *   (exit = route handler /api/platform/impersonation/end)
 *
 * Every action:
 *   1. Re-checks the caller is super_admin (defense-in-depth — the
 *      layout already gates, but server actions can be invoked from
 *      anywhere)
 *   2. Emits an audit_events row with action prefix `platform.*` so the
 *      action automatically surfaces in /platform/audit
 *   3. For status transitions: uses transitionSubscription() which
 *      enforces the FSM (canTransition) + writes the lifecycle event
 *      in the same transaction
 *
 * Note: this file's path remains `src/lib/subscription-os/actions.ts`
 * — the lib folder rename is out of scope for the Sprint 2 URL move.
 * The URL surface (route group + path) has moved to /platform; the
 * backend lib name persists.
 */

"use server";

import "server-only";
import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema/saas";
import { orgSubscriptions } from "@/lib/db/schema/subscriptions";
import { recordAuditEvent } from "@/features/audit/services";
import {
  requireSuperAdmin as requireSuperAdminCtx,
  requirePlatformViewer,
  getPlatformTier,
} from "@/features/auth/require-super-admin";
import {
  createImpersonationSession,
  IMPERSONATION_TTL_SECONDS,
} from "@/features/impersonation/session";
import { IMPERSONATION_COOKIE, IMPERSONATION_ENTER_PATH } from "@/features/impersonation/token-pure";
import { PLATFORM_HOME, isLiveHost, urlOnPlatform, requestHost } from "@/lib/platform-hosts";
import {
  transitionSubscription,
  recordLifecycleEvent,
} from "@/lib/billing/lifecycle";
import { isImpersonationEnabled, securityEncryptionSecret } from "@/lib/env";
import {
  MAX_TRIAL_EXTENSION_DAYS,
  extendedTrialEnd,
} from "./trial-extension-pure";
import { paidThroughAfterPayment } from "@/features/billing/access-pure";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

async function requireSuperAdmin(): Promise<{
  appUserId: string;
  isSuperAdmin: true;
}> {
  const ctx = await requireSuperAdminCtx();
  if (!ctx.appUser) {
    throw new Error("Forbidden — super_admin role required");
  }
  return { appUserId: ctx.appUser.id, isSuperAdmin: true };
}

async function loadOrgWithSub(organizationCode: string) {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  const [org] = await db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.organizationCode, organizationCode))
    .limit(1);
  if (!org) throw new Error(`Organization ${organizationCode} not found`);
  const [sub] = await db
    .select()
    .from(orgSubscriptions)
    .where(eq(orgSubscriptions.organizationId, org.id))
    .limit(1);
  if (!sub) throw new Error(`No subscription for ${organizationCode}`);
  return { org, sub };
}

// ============================================================================
// Action 1 — Extend trial
//
// The extension counts from whichever is later: the current trial end or
// now. Counting from an already-past end (e.g. a trial that lapsed months
// ago) used to leave the org still expired after the click.
// ============================================================================

export async function extendTrialAction(
  organizationCode: string,
  additionalDays: number,
): Promise<ActionResult> {
  if (!Number.isInteger(additionalDays) || additionalDays <= 0 || additionalDays > MAX_TRIAL_EXTENSION_DAYS) {
    return {
      ok: false,
      error: `additionalDays must be a whole number between 1 and ${MAX_TRIAL_EXTENSION_DAYS}`,
    };
  }
  try {
    const { appUserId } = await requireSuperAdmin();
    const { org, sub } = await loadOrgWithSub(organizationCode);
    if (sub.status !== "trial") {
      return {
        ok: false,
        error: `Cannot extend trial — subscription is in '${sub.status}' state`,
      };
    }
    const db = getDb();
    if (!db) throw new Error("Database not configured");
    const newEnd = extendedTrialEnd(sub.trialEndsAt, additionalDays, new Date());
    await db
      .update(orgSubscriptions)
      .set({ trialEndsAt: newEnd, updatedAt: new Date() })
      .where(eq(orgSubscriptions.id, sub.id));

    // Lifecycle event — non-transition, just records the act.
    await recordLifecycleEvent({
      organizationId: org.id,
      subscriptionId: sub.id,
      eventType: "trial_warned", // closest existing type — caveat documented
      actorKind: "admin",
      actorUserId: appUserId,
      payload: {
        action: "trial_extended",
        additionalDays,
        previousTrialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
        newTrialEndsAt: newEnd.toISOString(),
      },
    });

    await recordAuditEvent({
      actorUserId: appUserId,
      action: "platform.subscription.trial_extended",
      entityType: "organization",
      entityId: org.id,
      before: { trialEndsAt: sub.trialEndsAt?.toISOString() ?? null },
      after: { trialEndsAt: newEnd.toISOString() },
      metadata: { organizationCode, additionalDays },
    });

    revalidatePath(`/platform/${organizationCode}`);
    revalidatePath("/platform/organizations");
    revalidatePath("/platform/audit");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "extend failed" };
  }
}

// ============================================================================
// Stage 6 — Record a payment (manual, no PSP yet)
//
// Sets the subscription to active and moves the paid-through date forward by
// N months, counted from the later of today / the current period end. This
// is what reopens a company closed by the unpaid lockout.
// ============================================================================

export async function recordPaymentAction(
  organizationCode: string,
  months: number,
): Promise<ActionResult> {
  if (!Number.isInteger(months) || months < 1 || months > 36) {
    return { ok: false, error: "months must be a whole number between 1 and 36" };
  }
  try {
    const { appUserId } = await requireSuperAdmin();
    const { org, sub } = await loadOrgWithSub(organizationCode);
    if (sub.status === "purged") {
      return { ok: false, error: "Subscription is purged — assign a new plan instead." };
    }
    const db = getDb();
    if (!db) throw new Error("Database not configured");
    const now = new Date();
    // A lapsed trial / grace / suspension starts a fresh period today.
    const currentEnd = sub.status === "active" || sub.status === "cancelling" ? sub.currentPeriodEndsAt : null;
    const newEnd = paidThroughAfterPayment(currentEnd, months, now);
    const wasClosed = sub.status !== "active" && sub.status !== "trial";
    await db
      .update(orgSubscriptions)
      .set({
        status: "active",
        currentPeriodStartsAt: currentEnd && currentEnd > now ? sub.currentPeriodStartsAt : now,
        currentPeriodEndsAt: newEnd,
        gracePeriodEndsAt: null,
        suspendedAt: null,
        cancelledAt: null,
        ...(wasClosed ? { reactivatedAt: now, reactivationCount: sub.reactivationCount + 1 } : {}),
        updatedAt: now,
      })
      .where(eq(orgSubscriptions.id, sub.id));

    await recordLifecycleEvent({
      organizationId: org.id,
      subscriptionId: sub.id,
      eventType: sub.status === "active" ? "renewed" : wasClosed ? "reactivated" : "activated",
      actorKind: "admin",
      actorUserId: appUserId,
      payload: {
        action: "payment_recorded",
        months,
        fromStatus: sub.status,
        previousPeriodEndsAt: sub.currentPeriodEndsAt?.toISOString() ?? null,
        newPeriodEndsAt: newEnd.toISOString(),
      },
    });
    await recordAuditEvent({
      actorUserId: appUserId,
      action: "platform.subscription.payment_recorded",
      entityType: "organization",
      entityId: org.id,
      before: { status: sub.status, currentPeriodEndsAt: sub.currentPeriodEndsAt?.toISOString() ?? null },
      after: { status: "active", currentPeriodEndsAt: newEnd.toISOString() },
      metadata: { organizationCode, months },
    });

    revalidatePath(`/platform/${organizationCode}`);
    revalidatePath("/platform/organizations");
    revalidatePath("/platform/audit");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "record payment failed" };
  }
}

// ============================================================================
// Action 2 — Mark as comp (internal complimentary)
// ============================================================================

export async function markAsCompAction(
  organizationCode: string,
  reason: string,
): Promise<ActionResult> {
  if (!reason.trim()) {
    return { ok: false, error: "Reason is required for audit trail" };
  }
  try {
    const { appUserId } = await requireSuperAdmin();
    const { org, sub } = await loadOrgWithSub(organizationCode);
    if (sub.isInternalComp) {
      return { ok: false, error: "Subscription is already marked as comp" };
    }
    const db = getDb();
    if (!db) throw new Error("Database not configured");
    await db
      .update(orgSubscriptions)
      .set({ isInternalComp: true, updatedAt: new Date() })
      .where(eq(orgSubscriptions.id, sub.id));

    await recordLifecycleEvent({
      organizationId: org.id,
      subscriptionId: sub.id,
      eventType: "comp_granted",
      actorKind: "admin",
      actorUserId: appUserId,
      payload: { reason },
    });

    await recordAuditEvent({
      actorUserId: appUserId,
      action: "platform.subscription.comp_granted",
      entityType: "organization",
      entityId: org.id,
      before: { isInternalComp: false },
      after: { isInternalComp: true },
      metadata: { organizationCode, reason },
    });

    revalidatePath(`/platform/${organizationCode}`);
    revalidatePath("/platform/organizations");
    revalidatePath("/platform/audit");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "comp failed" };
  }
}

// ============================================================================
// Action 3 — Cancel subscription
// ============================================================================

export async function cancelSubscriptionAction(
  organizationCode: string,
  reason: string,
): Promise<ActionResult> {
  if (!reason.trim()) {
    return { ok: false, error: "Cancellation reason is required for audit trail" };
  }
  try {
    const { appUserId } = await requireSuperAdmin();
    const { org, sub } = await loadOrgWithSub(organizationCode);
    if (sub.status === "cancelled" || sub.status === "cancelling") {
      return { ok: false, error: "Subscription is already cancelled or cancelling" };
    }

    // FSM-safe transition: trial / active / grace -> cancelling.
    // The cron later moves cancelling -> cancelled at currentPeriodEndsAt.
    await transitionSubscription({
      organizationId: org.id,
      subscriptionId: sub.id,
      toStatus: "cancelling",
      eventType: "cancellation_requested",
      actorKind: "admin",
      actorUserId: appUserId,
      payload: { reason, requestedFromStatus: sub.status },
      setColumns: { cancelledAt: new Date() },
    });

    await recordAuditEvent({
      actorUserId: appUserId,
      action: "platform.subscription.cancelled",
      entityType: "organization",
      entityId: org.id,
      before: { status: sub.status, cancelledAt: null },
      after: { status: "cancelling", cancelledAt: new Date().toISOString() },
      metadata: { organizationCode, reason },
    });

    revalidatePath(`/platform/${organizationCode}`);
    revalidatePath("/platform/organizations");
    revalidatePath("/platform/audit");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "cancel failed" };
  }
}

// ============================================================================
// Impersonation — read-only "View as customer" (Stage 10.7 Phase 4 #6)
// ============================================================================
//
// start: authenticates the operator (admin OR support tier), persists a
// server-side session row (migration 0197) and sets an HMAC-signed cookie.
// The org swap lives in getCurrentUserContext() (features/auth/permissions),
// the hard write-block in src/middleware.ts (+ requireSuperAdmin /
// requirePermission), and EXIT is the route handler
// /api/platform/impersonation/end (a server action would be refused by the
// write gate like every other POST while a session is active).
//
// NOTE: this is a "use server" file — only async functions may be exported.

export async function startImpersonationAction(
  organizationCode: string,
): Promise<ActionResult & { openUrl?: string }> {
  // P0 security — impersonation is OFF by default. Gate BEFORE the
  // auth check so the path is fully dark (no audit row, no cookie)
  // unless an operator deliberately sets PLATFORM_IMPERSONATION_ENABLED=1.
  if (!isImpersonationEnabled()) {
    return { ok: false, error: "Impersonation is disabled." };
  }
  try {
    const secret = securityEncryptionSecret();
    if (!secret || secret.length < 32) {
      return {
        ok: false,
        error: "Impersonation unavailable — SECURITY_ENCRYPTION_SECRET is not configured.",
      };
    }
    // Admin OR support tier (both browse read-only); throws otherwise.
    const ctx = await requirePlatformViewer();
    if (!ctx.appUser) return { ok: false, error: "Not authenticated" };
    if (ctx.impersonation) {
      return { ok: false, error: "Already viewing as a customer — exit first." };
    }
    const tier = getPlatformTier(ctx.appUser.email);
    if (!tier) return { ok: false, error: "Forbidden" };

    const db = getDb();
    if (!db) throw new Error("Database not configured");
    const [org] = await db
      .select({
        id: organizations.id,
        code: organizations.organizationCode,
        products: organizations.productsEnabled,
      })
      .from(organizations)
      .where(eq(organizations.organizationCode, organizationCode))
      .limit(1);
    if (!org) throw new Error(`Organization ${organizationCode} not found`);

    const started = await createImpersonationSession({
      adminUserId: ctx.appUser.id,
      operatorEmail: ctx.appUser.email,
      organizationId: org.id,
      organizationCode: org.code,
      tier,
      secret,
    });

    // On live addresses the customer's pages open on the customer's own
    // platform, where this operator has a separate session. The signed token
    // is carried over; it works only for this operator's account.
    const host = requestHost(await headers());
    const platform = org.products?.includes("mgmt") || !org.products?.includes("dev") ? "management" : "development";
    const openUrl = urlOnPlatform(
      platform,
      isLiveHost(host)
        ? `${IMPERSONATION_ENTER_PATH}?t=${encodeURIComponent(started.token)}`
        : PLATFORM_HOME[platform],
      host,
    );

    const jar = await cookies();
    if (!isLiveHost(host)) jar.set(IMPERSONATION_COOKIE, started.token, {
      maxAge: IMPERSONATION_TTL_SECONDS,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });

    await recordAuditEvent({
      actorUserId: ctx.appUser.id,
      organizationId: org.id,
      action: "platform.impersonate.start",
      entityType: "organization",
      entityId: org.id,
      metadata: {
        organizationCode: org.code,
        sessionId: started.sessionId,
        tier,
        ttlSeconds: IMPERSONATION_TTL_SECONDS,
        mode: "read-only",
      },
    });

    revalidatePath("/platform/audit");
    return { ok: true, openUrl };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "impersonate start failed",
    };
  }
}
