export interface PortalNavItem {
  href: string;
  label: string;
  /** Match this path only, not the pages below it. */
  exact?: boolean;
  /** Belongs to the section (keeps it lit) but is not offered as a tab. */
  hidden?: boolean;
}
export interface PortalSection {
  label: string;
  items: PortalNavItem[];
}

/** The open section and tab: the most specific href the path lives under. */
export function activePortalNav(
  sections: PortalSection[],
  pathname: string,
): { section: PortalSection; item: PortalNavItem } | null {
  let best: { section: PortalSection; item: PortalNavItem } | null = null;
  for (const section of sections) {
    for (const item of section.items) {
      const hit = pathname === item.href || (!item.exact && pathname.startsWith(item.href + "/"));
      if (hit && (!best || item.href.length > best.item.href.length)) best = { section, item };
    }
  }
  return best;
}
