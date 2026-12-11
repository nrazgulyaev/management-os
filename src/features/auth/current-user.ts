import "server-only";

import { cache } from "react";
import { getActiveAppUserRow } from "./active-membership";
import { getActiveImpersonation } from "@/features/impersonation/active";

export interface CurrentUser {
  id: string;
  authUserId: string;
  email: string;
  fullName: string;
  status: string;
  /**
   * STAB-4 — the current user's organization. Required for multi-tenant
   * server actions (team invites, etc.) that previously hardcoded
   * `ARCONIQUE_DEFAULT` and would have leaked across tenants.
   */
  organizationId: string;
}

/**
 * Resolves the Supabase auth user → app_users row. Returns null when no
 * session, no Supabase config, or no app_users record yet.
 *
 * PERF: React `cache()` dedups the app_users lookup across the many callers in
 * a single render (layout guard, products-access, dashboard shell, page body
 * all call this). Request-scoped — no cross-request staleness.
 */
export const getCurrentAppUser = cache(
  async (): Promise<CurrentUser | null> => {
    // Stage 3 — a login may belong to several companies; act as the one
    // picked in the company switcher.
    const u = await getActiveAppUserRow();

    if (!u) return null;
    // Stage 10.7 Phase 4 #6 — "view as customer" resolves the TARGET org.
    const impersonating = await getActiveImpersonation();
    return {
      id: u.id,
      authUserId: u.authUserId!,
      email: u.email,
      fullName: u.fullName,
      status: u.status,
      organizationId: impersonating?.organizationId ?? u.organizationId,
    };
  },
);
