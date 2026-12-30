import "server-only";
import { cache } from "react";
import { MGMT_DASHBOARD_NAV, type DashboardNavGroup } from "@/config/navigation/management";
import { focusSections, hiddenInMenu, shortMenu } from "@/config/navigation/role-sections";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getCabinetAccess } from "@/features/keystone/access";
import { accessKeyFor } from "@/config/navigation/page-access";
import { MobileNav } from "./mobile-nav";
import { NavRail } from "./nav-rail";
import { SectionTabs } from "./section-tabs";

/**
 * Management OS navigation: the section rail and the tabs of the open section.
 *
 * Both read one tree, filtered by the keystone "who sees what" matrix: a role
 * an admin un-ticked for a cabinet does not see its pages. If the matrix
 * cannot be read, everything is listed (the pages still check access).
 */
const visibleNav = cache(async (): Promise<{ groups: DashboardNavGroup[]; focus: string[] | null }> => {
  let canSee: (cabinetKey: string) => boolean = () => true;
  let focus: Set<string> | null = null;
  let menu: Set<string> | null = null;
  let roles: readonly string[] = [];
  const [access, ctx] = await Promise.allSettled([getCabinetAccess(), getCurrentUserContext()]);
  if (access.status === "fulfilled") canSee = access.value.canSee;
  if (ctx.status === "fulfilled" && ctx.value.mode !== "demo") {
    focus = focusSections(ctx.value.roles);
    menu = shortMenu(ctx.value.roles);
    roles = ctx.value.roles;
  }
  const groups = MGMT_DASHBOARD_NAV.map((g) => ({
    ...g,
    items: g.items.filter((item) => {
      const key = accessKeyFor(item.href);
      return (key === null || canSee(key)) && (!menu || menu.has(item.href)) && !hiddenInMenu(roles, item.href);
    }),
  })).filter((g) => g.items.length > 0);
  return { groups, focus: focus && [...focus] };
});

export async function DashboardSidebar() {
  const { groups, focus } = await visibleNav();
  return <NavRail groups={groups} focus={focus} homeHref="/dashboard" product="Management OS" />;
}

export async function DashboardSectionTabs() {
  const { groups } = await visibleNav();
  return <SectionTabs groups={groups} homeHref="/dashboard" />;
}

export async function DashboardMobileNav() {
  const { groups, focus } = await visibleNav();
  return <MobileNav groups={groups} focus={focus} homeHref="/dashboard" />;
}
