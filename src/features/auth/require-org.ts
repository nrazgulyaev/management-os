import "server-only";

import { getCurrentUserContext } from "./permissions";
import { getScopedOrgId } from "./org-context";

/**
 * TENANT-1 — canonical org-resolution helper for server actions on
 * multi-tenant tables. Use this instead of the legacy
 * `getOrganizationByCode("ARCONIQUE_DEFAULT")` pattern. Throws if the
 * caller has no authenticated session (server actions should already
 * have called `requirePermission` / `requireInternalUser` upstream).
 *
 * Pattern:
 *
 *   export async function createX(input) {
 *     await requirePermission("x.write");
 *     const organizationId = await requireOrgId();
 *     await db.insert(xTable).values({ ...input, organizationId });
 *   }
 *
 * For UPDATE/DELETE, AND the WHERE clause with the orgId to prevent
 * cross-tenant mutation:
 *
 *   await db.update(xTable).set({ ... }).where(
 *     and(eq(xTable.id, id), eq(xTable.organizationId, organizationId)),
 *   );
 *
 * The "demo" mode (no DB configured) bypasses tenancy entirely and
 * returns a sentinel org id; downstream INSERTs will only run when
 * `requireDb()` returns a real DB.
 */
export async function requireOrgId(): Promise<string> {
  // SEC-3b — an explicit scope (cron / webhook working for one org) wins.
  const scoped = getScopedOrgId();
  if (scoped) return scoped;

  const ctx = await getCurrentUserContext();
  if (ctx.mode === "demo") {
    return "00000000-0000-0000-0000-000000000000";
  }
  const orgId = ctx.appUser?.organizationId;
  if (orgId) return orgId;

  // SEC-3b — no session and no explicit scope: refuse. There used to be a
  // fallback to the ARCONIQUE_DEFAULT org here, which made every scheduled
  // job work on the internal org only and let anonymous paths read it.
  // Code without a session must wrap its work in runWithOrgContext().
  throw new Error(
    "No organization context — caller is not authenticated. Run requirePermission/requireInternalUser upstream, or wrap session-less work (cron, webhook) in runWithOrgContext(orgId, fn).",
  );
}
