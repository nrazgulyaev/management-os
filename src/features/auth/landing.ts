import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { getDb } from "@/lib/db/client";
import { appUsersOwners } from "@/lib/db/schema/access-grants";
import { roles, userRoles } from "@/lib/db/schema/identity";
import { appUserRoles } from "@/lib/db/schema/role-cabinets";
import { organizations } from "@/lib/db/schema/saas";
import { PLATFORM_HOME, platformForHost, type PlatformKey, requestHost } from "@/lib/platform-hosts";
import { coerceProductSlugs, type ProductSlug } from "@/lib/products";
import { getCurrentAuthUser } from "@/lib/supabase/server";
import { getActiveAppUserRow, getMyMemberships, setActiveOrgCookie } from "./active-membership";
import { allowedProductsFromMetadata } from "./demo-read-only-pure";
import { INTERNAL_ROLES, type RoleKey } from "./permission-matrix";
import { deriveAdminFlags } from "./require-super-admin-pure";
import { decideLanding, pathAfterSignIn, type AccountHome, type LandingDecision } from "./landing-pure";

const PLATFORM_OF: Record<ProductSlug, PlatformKey> = { mgmt: "management", dev: "development" };

/**
 * Platform of the address this request came to. Null where no single platform
 * signs in: localhost, previews, the old shared address and the public website
 * (both only sign in for the Claude connector).
 */
export async function currentPlatform(): Promise<PlatformKey | null> {
  const platform = platformForHost(requestHost(await headers()));
  return platform === "subscription" ? null : platform;
}

/** Signed-in home of the current address. */
export async function currentPlatformHome(): Promise<string> {
  return PLATFORM_HOME[(await currentPlatform()) ?? "management"];
}

/** Every platform the signed-in login can use, preferred company first. */
async function accountHomes(): Promise<AccountHome[]> {
  const db = getDb();
  const auth = await getCurrentAuthUser();
  if (!db || !auth) return [];
  const active = await getActiveAppUserRow();
  const members = (await getMyMemberships())
    .filter((m) => m.status === "active" || m.status === "invited")
    .sort((a, b) => Number(b.id === active?.id) - Number(a.id === active?.id));
  const homes: AccountHome[] = [];

  if (members.length > 0) {
    const ids = members.map((m) => m.id);
    const [roleRows, cabinetRows, ownerRows, orgRows] = await Promise.all([
      db
        .select({ userId: userRoles.userId, key: roles.key })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(inArray(userRoles.userId, ids)),
      db
        .select({ userId: appUserRoles.userId })
        .from(appUserRoles)
        .where(and(inArray(appUserRoles.userId, ids), eq(appUserRoles.isActive, true))),
      db
        .select({ userId: appUsersOwners.appUserId })
        .from(appUsersOwners)
        .where(
          and(
            inArray(appUsersOwners.appUserId, ids),
            eq(appUsersOwners.status, "active"),
            eq(appUsersOwners.grantType, "owner_portal"),
          ),
        ),
      db
        .select({ id: organizations.id, products: organizations.productsEnabled })
        .from(organizations)
        .where(inArray(organizations.id, members.map((m) => m.organizationId))),
    ]);
    const allowed = allowedProductsFromMetadata(auth.app_metadata);

    for (const m of members) {
      const keys = roleRows.filter((r) => r.userId === m.id).map((r) => r.key as RoleKey);
      const { isSuperAdmin } = deriveAdminFlags(
        keys,
        m.email,
        process.env.PLATFORM_ADMIN_EMAILS,
        process.env.PLATFORM_SUPPORT_EMAILS,
      );
      const isStaff =
        isSuperAdmin ||
        keys.some((k) => INTERNAL_ROLES.includes(k)) ||
        cabinetRows.some((r) => r.userId === m.id);
      const products: ProductSlug[] = isSuperAdmin
        ? ["mgmt", "dev"]
        : coerceProductSlugs(orgRows.find((o) => o.id === m.organizationId)?.products).filter(
            (p) => !allowed || allowed.includes(p),
          );
      if (isStaff) {
        for (const p of ["mgmt", "dev"] as const) {
          if (products.includes(p)) {
            homes.push({ platform: PLATFORM_OF[p], kind: "staff", organizationId: m.organizationId });
          }
        }
      }
      if (isSuperAdmin) homes.push({ platform: "platform", kind: "operator", organizationId: m.organizationId });
      if (ownerRows.some((r) => r.userId === m.id)) {
        homes.push({ platform: "management", kind: "owner", organizationId: m.organizationId });
      }
    }
  }

  const { getInvestorSession } = await import("@/lib/investor-portal/session");
  if (await getInvestorSession()) homes.push({ platform: "development", kind: "investor" });
  const { getBuyerSession } = await import("@/lib/buyer-portal/session");
  if (await getBuyerSession()) homes.push({ platform: "development", kind: "buyer" });

  // Staff pages before client portals, whatever the company.
  const isStaffHome = (h: AccountHome) => Number(h.kind === "staff");
  return homes.sort((a, b) => isStaffHome(b) - isStaffHome(a));
}

/** Does the signed-in account belong to `platform`, and to which part of it? */
export async function resolveLanding(platform: PlatformKey | null): Promise<LandingDecision> {
  return decideLanding(platform, await accountHomes());
}

/** Client portal of this platform for an account without a staff role, or null. */
export async function clientPortalPath(platform: PlatformKey): Promise<string | null> {
  const home = (await accountHomes()).find((h) => h.platform === platform && h.kind !== "staff" && h.kind !== "operator");
  return home ? pathAfterSignIn(home, null) : null;
}

/**
 * Path to open after sign-in. Switches to a company that has this platform and
 * starts Development OS staff in the cabinet of their role.
 */
export async function openLanding(home: AccountHome, next: string | null): Promise<string> {
  if (home.organizationId && (await getActiveAppUserRow())?.organizationId !== home.organizationId) {
    await setActiveOrgCookie(home.organizationId);
  }
  const path = pathAfterSignIn(home, next);
  if (path !== PLATFORM_HOME.development || home.kind !== "staff") return path;
  try {
    const me = (await getMyMemberships()).find((m) => m.organizationId === home.organizationId);
    const { resolveLandingPageForUserId } = await import(
      "@/lib/development/server/roles/landing-resolver"
    );
    return me ? await resolveLandingPageForUserId(me.id, path) : path;
  } catch {
    return path;
  }
}

/** Where to go once the second factor is confirmed. */
export async function landingAfterMfa(): Promise<string> {
  try {
    const decision = await resolveLanding(await currentPlatform());
    if (decision.kind === "here") return await openLanding(decision.home, null);
  } catch {
    // The layouts check access again.
  }
  return currentPlatformHome();
}
