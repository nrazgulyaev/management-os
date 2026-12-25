import "server-only";
import { cache } from "react";
import { DEV_DASHBOARD_NAV } from "@/config/navigation/development";
import { devNavFor } from "@/config/navigation/dev-role-nav";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { listUserRoles } from "@/lib/development/server/roles/role-queries";
import { MobileNav } from "./mobile-nav";
import { NavRail } from "./nav-rail";
import { SectionTabs } from "./section-tabs";

const HOME = "/development-os";

/** Development OS navigation: same rail and tabs as Management OS, own tree. */
const devNav = cache(async () => {
  try {
    const ctx = await getCurrentUserContext();
    if (ctx.mode === "demo" || !ctx.appUser || ctx.isOrgAdmin || ctx.isSuperAdmin) return devNavFor(DEV_DASHBOARD_NAV, [], null);
    const roles = await listUserRoles(ctx.appUser.id);
    return devNavFor(DEV_DASHBOARD_NAV, roles.map((r) => r.roleKey), roles.find((r) => r.isPrimary)?.roleKey ?? null);
  } catch {
    return devNavFor(DEV_DASHBOARD_NAV, [], null);
  }
});

export async function DevelopmentSidebar() {
  return <NavRail {...await devNav()} homeHref={HOME} product="Development OS" />;
}

export async function DevelopmentSectionTabs() {
  return <SectionTabs groups={(await devNav()).groups} homeHref={HOME} />;
}

export async function DevelopmentMobileNav() {
  return <MobileNav {...await devNav()} homeHref={HOME} />;
}
