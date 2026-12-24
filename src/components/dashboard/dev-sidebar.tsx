import { DEV_DASHBOARD_NAV } from "@/config/development-nav";
import { SidebarBrand } from "./sidebar-brand";
import { SidebarNav } from "./sidebar-nav";

/** Development OS sidebar: same tree component as Management OS, own nav. */
export function DevelopmentSidebar({ workspaceSubtitle }: { workspaceSubtitle?: string } = {}) {
  return (
    <aside className="sidebar">
      <SidebarBrand href="/development-os" product="Development OS" workspaceSubtitle={workspaceSubtitle} />
      <SidebarNav groups={DEV_DASHBOARD_NAV} homeHref="/development-os" storageKey="dev-nav" />
    </aside>
  );
}
