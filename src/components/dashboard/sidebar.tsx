import { MGMT_DASHBOARD_NAV } from "@/config/dashboard-nav";
import { getCabinetAccess } from "@/features/keystone/access";
import { cabinetForNavHref } from "@/features/keystone/matrix";
import { SidebarBrand } from "./sidebar-brand";
import { SidebarNav } from "./sidebar-nav";

/**
 * Sprint _handoff/ Task 5 — Management OS sidebar.
 *
 * Server component: decides which groups the viewer may see, then hands the
 * tree to `<SidebarNav>` (client: folding + active row). Styles: `.sbn-*` in
 * `src/styles/theme-pages.css`. Hidden at 900px and below, where
 * `MobileTabbar` takes over.
 */

interface SidebarProps {
  workspaceSubtitle?: string;
}

export async function DashboardSidebar({
  workspaceSubtitle,
}: SidebarProps = {}) {
  // Block 08 — the override-aware "who-sees-what" matrix now actually
  // filters the nav. A role that an admin un-ticked for a cabinet no
  // longer sees that nav row. Demo mode / super-admin see everything.
  // A resolve failure must never blank the whole sidebar, so we fall
  // back to showing every group/item.
  let canSee: (cabinetKey: string) => boolean = () => true;
  try {
    const access = await getCabinetAccess();
    canSee = access.canSee;
  } catch {
    canSee = () => true;
  }

  const visibleGroups = MGMT_DASHBOARD_NAV.map((g) => ({
    ...g,
    items: g.items.filter((item) => {
      const cabinet = cabinetForNavHref(item.href);
      return cabinet === null || canSee(cabinet);
    }),
  })).filter((g) => g.items.length > 0);

  return (
    <aside className="sidebar">
      <SidebarBrand href="/dashboard" product="Management OS" workspaceSubtitle={workspaceSubtitle} />
      <SidebarNav groups={visibleGroups} homeHref="/dashboard" storageKey="mgmt-nav" />
    </aside>
  );
}
