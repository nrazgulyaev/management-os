/**
 * Stage 3 — one login, several companies. Pure selection of the active
 * membership (app_users row) for a login.
 */

/** Kept per address, like the session. (`arc_active_org` was shared by all addresses.) */
export const ACTIVE_ORG_COOKIE = "arc_company";

export interface MembershipRow {
  id: string;
  organizationId: string;
  status: string;
  createdAt: Date | string;
}

/**
 * Pick the membership to act as:
 *  1. the row whose organisation matches the switcher cookie (if usable),
 *  2. otherwise the oldest usable row (deterministic default),
 *  3. otherwise (all archived/suspended) the oldest row, so existing
 *     suspended-account handling still sees the user.
 * The cookie only ever SELECTS among the caller's own rows — it can never
 * grant a membership the login does not have.
 */
export function pickActiveMembership<T extends MembershipRow>(
  rows: readonly T[],
  cookieOrgId: string | null | undefined,
): T | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  const usable = sorted.filter((r) => r.status === "active" || r.status === "invited");
  if (cookieOrgId) {
    const hit = usable.find((r) => r.organizationId === cookieOrgId);
    if (hit) return hit;
  }
  return usable[0] ?? sorted[0];
}
