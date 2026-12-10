/**
 * PLATFORM-ADMIN-ALLOWLIST — pure, dependency-free core of the platform-admin
 * gate (SIGNUP-ESCALATION-FIX, PRs #302/#303). Extracted so the fail-closed
 * behaviour can be unit-tested without pulling in the `server-only` /
 * `getCurrentUserContext` (DB) graph. Mirrors the codebase's *-pure convention
 * (statement-net-pure, login-throttle-pure, products-access-pure).
 *
 * `super_admin` (global `user_roles`) is minted for EVERY org admin by both
 * provisioning paths, so it conflates "org admin" with "platform operator". The
 * platform operator is instead identified by an explicit env allowlist —
 * `PLATFORM_ADMIN_EMAILS` (comma-separated, case-insensitive, whitespace
 * trimmed). FAIL-CLOSED by construction: an unset/empty allowlist yields an
 * empty set, so `isPlatformAdminEmail` returns false for every address. The
 * server wrapper (require-super-admin.ts) supplies `process.env.PLATFORM_ADMIN_EMAILS`.
 */

/** Parse the raw comma-separated env value into a normalized email set. */
export function parsePlatformAdminEmails(raw: string | null | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0),
  );
}

/**
 * Is `email` on the platform-admin allowlist parsed from `raw`? Case-insensitive
 * and whitespace-insensitive. Returns false for a null/empty email OR an
 * unset/empty allowlist (fail-closed).
 */
export function isPlatformAdminEmailIn(
  email: string | null | undefined,
  raw: string | null | undefined,
): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return parsePlatformAdminEmails(raw).has(normalized);
}

/**
 * PLATFORM-SUPPORT-TIER (Stage 10.7 Phase 4 #6) — restricted operator tier.
 *
 * `PLATFORM_SUPPORT_EMAILS` (same parsing + fail-closed semantics as the
 * admin allowlist) lists support staff who may VIEW Platform OS and browse
 * tenants read-only, but may not change plans, comp/trial/cancel, create
 * tenants, edit branding or touch any other billing / org state. Chosen over
 * a DB role because the admin gate is already an env allowlist (a DB role
 * would be a second source of truth, and a tenant admin can mint DB roles
 * for their own org — the exact escalation this allowlist exists to stop).
 *
 * If an address is on BOTH lists the admin tier wins.
 */
export type PlatformTier = "admin" | "support";

export function platformTierIn(
  email: string | null | undefined,
  adminRaw: string | null | undefined,
  supportRaw: string | null | undefined,
): PlatformTier | null {
  if (isPlatformAdminEmailIn(email, adminRaw)) return "admin";
  if (isPlatformAdminEmailIn(email, supportRaw)) return "support";
  return null;
}

/**
 * Split the `super_admin` role key into the two powers it used to conflate:
 *  - isOrgAdmin: the role alone — full rights inside the user's own org;
 *  - isSuperAdmin: role AND an operator allowlist entry (admin or support)
 *    — platform-wide power (cross-product, platform reference data, view-as).
 * Fail-closed: with both allowlists unset nobody is a platform operator.
 */
export function deriveAdminFlags(
  roleKeys: readonly string[],
  email: string | null | undefined,
  adminRaw: string | null | undefined,
  supportRaw: string | null | undefined,
): { isOrgAdmin: boolean; isSuperAdmin: boolean } {
  const isOrgAdmin = roleKeys.includes("super_admin");
  const isSuperAdmin = isOrgAdmin && platformTierIn(email, adminRaw, supportRaw) !== null;
  return { isOrgAdmin, isSuperAdmin };
}
