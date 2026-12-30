import type { DashboardNavGroup } from "@/config/navigation/management";

/** Pages that live at another address than the menu line they belong to. */
const BELONGS_TO: [string, string][] = [
  ["/dashboard/guest-ai", "/dashboard/concierge"],
  ["/dashboard/ai-drafts", "/dashboard/ai"],
  ["/dashboard/digests", "/dashboard/ai"],
  ["/dashboard/system", "/dashboard/system/health"],
];

/** The one page to light up: the most specific href the path lives under, so
 *  /dashboard/bookings/sync marks "Channel sync" and not "Bookings" as well. */
export function activeNavHref(
  groups: Pick<DashboardNavGroup, "items">[],
  pathname: string,
  homeHref: string,
): string | null {
  const moved = BELONGS_TO.find(([from]) => pathname === from || pathname.startsWith(from + "/"));
  if (moved) pathname = moved[1];
  let best: string | null = null;
  for (const g of groups) {
    for (const { href } of g.items) {
      const hit = pathname === href || (href !== homeHref && pathname.startsWith(href + "/"));
      if (hit && (best === null || href.length > best.length)) best = href;
    }
  }
  return best;
}

/** Rail sections in view and the ones behind "More". The open section is
 *  always in view, whatever the role usually works with. */
export function splitRail(
  groups: DashboardNavGroup[],
  focus: readonly string[] | null,
  activeTitle: string | null,
): { shown: DashboardNavGroup[]; rest: DashboardNavGroup[] } {
  if (!focus) return { shown: groups, rest: [] };
  const inView = (g: DashboardNavGroup) => focus.includes(g.title) || g.title === activeTitle;
  return { shown: groups.filter(inView), rest: groups.filter((g) => !inView(g)) };
}
