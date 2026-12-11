import "server-only";

import { cache } from "react";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { roles, userRoles } from "@/lib/db/schema/identity";
import { isDbConfigured } from "@/lib/env";
import { getCurrentAuthUser } from "@/lib/supabase/server";
import { INTERNAL_ROLES, type CurrentUserContext, type RoleKey } from "./permission-matrix";
import { deriveAdminFlags } from "./require-super-admin-pure";
import { getActiveAppUserRow } from "./active-membership";

/**
 * The REAL logged-in user's context, with no impersonation overlay applied.
 * `getCurrentUserContext()` (permissions.ts) layers the "view as customer"
 * org swap on top of this; the impersonation resolver itself must read THIS
 * (it needs the operator's true identity, and reading the overlaid context
 * would be circular).
 *
 * Stage 10.6.B.2-fix — wrapped in React's `cache()` so the layout +
 * every server component in a single render share ONE DB roundtrip
 * instead of N. Before the wrap, every page handler that called
 * `requirePermission()` re-queried `app_users + user_roles + roles`
 * even though the layout had already done it; on production the
 * compounded load was a primary contributor to the 13 P0 500s.
 */
export const getBaseUserContext = cache(
  async function getBaseUserContext(): Promise<CurrentUserContext> {
    if (!isDbConfigured()) {
      return {
        mode: "demo",
        appUser: null,
        roles: [],
        isInternal: true,
        isSuperAdmin: false,
      };
    }

    const auth = await getCurrentAuthUser();
    const db = getDb();
    if (!auth || !db) {
      return {
        mode: "live",
        appUser: null,
        roles: [],
        isInternal: false,
        isSuperAdmin: false,
      };
    }

    // Stage 3 — the membership picked in the company switcher.
    const user = await getActiveAppUserRow();

    if (!user) {
      return {
        mode: "live",
        appUser: null,
        roles: [],
        isInternal: false,
        isSuperAdmin: false,
      };
    }

    const ur = await db
      .select({ key: roles.key })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, user.id));

    const roleKeys = ur.map((r) => r.key as RoleKey);
    // The `super_admin` role key is held by every tenant's admin. On its own
    // it only makes them an ORGANISATION admin; platform-operator power also
    // requires the email to be on the platform allowlist (fail-closed).
    const { isOrgAdmin, isSuperAdmin } = deriveAdminFlags(
      roleKeys,
      user.email,
      process.env.PLATFORM_ADMIN_EMAILS,
      process.env.PLATFORM_SUPPORT_EMAILS,
    );
    return {
      mode: "live",
      appUser: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        organizationId: user.organizationId,
      },
      roles: roleKeys,
      isInternal: roleKeys.some((r) => INTERNAL_ROLES.includes(r)),
      isSuperAdmin,
      isOrgAdmin,
    };
  },
);
