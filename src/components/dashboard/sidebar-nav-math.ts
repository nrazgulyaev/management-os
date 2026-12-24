import type { DashboardNavGroup } from "@/config/navigation/management";

/** The one row to light up: the most specific href the path lives under, so
 *  /dashboard/bookings/sync marks "Sync" and not "Bookings" as well. */
export function activeNavHref(
  groups: Pick<DashboardNavGroup, "items">[],
  pathname: string,
  homeHref: string,
): string | null {
  let best: string | null = null;
  for (const g of groups) {
    for (const { href } of g.items) {
      const hit = pathname === href || (href !== homeHref && pathname.startsWith(href + "/"));
      if (hit && (best === null || href.length > best.length)) best = href;
    }
  }
  return best;
}

const ACRONYMS = new Set(["AI", "QA", "QC", "BOQ", "CFO", "HR", "KPI"]);

/** "INVENTORY · PROCUREMENT" (config style) -> "Inventory · procurement". */
export function navGroupTitle(title: string): string {
  const words = title.split(" ").map((w) => (ACRONYMS.has(w) ? w : w.toLowerCase()));
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
