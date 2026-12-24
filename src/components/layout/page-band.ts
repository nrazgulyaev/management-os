/**
 * Section front pages open with a photo band behind the page title (the
 * approved concept's villa / architecture photography). Inner pages stay
 * plain, so the photo marks "you are at the top of a section".
 */
const BANDS: Record<string, string> = {
  "/dashboard/projects": "villa-hillside",
  "/dashboard/villas": "villa-courtyard",
  "/dashboard/owners": "villa-hillside",
  "/dashboard/bookings": "bali-coast",
  "/dashboard/channels": "bali-coast",
  "/dashboard/guests": "villa-pool",
  "/dashboard/guest-stays": "villa-pool",
  "/dashboard/concierge": "villa-courtyard",
  "/dashboard/owner-stays": "villa-courtyard",
  "/dashboard/operations": "villa-pool-2",
  "/dashboard/inventory": "villa-courtyard",
  "/dashboard/finance": "villa-hillside",
  "/dashboard/pricing": "bali-coast",
  "/dashboard/direct-bookings": "bali-coast",
  "/dashboard/guest-journey": "villa-pool",
  "/dashboard/owner-intelligence": "villa-hillside",
  "/dashboard/utilities": "villa-pool-2",
  "/dashboard/maintenance-intelligence": "villa-pool-2",
  "/dashboard/service-fulfilment": "villa-pool",
  "/dashboard/documents": "villa-courtyard",
  "/dashboard/ai": "villa-pool-2",

  "/development-os/projects": "project-aerial",
  "/development-os/sales": "villa-hillside",
  "/development-os/investors": "project-aerial",
  "/development-os/finance": "villa-hillside",
  "/development-os/marketing": "bali-coast",
  "/development-os/procurement": "villa-pool-2",
  "/development-os/warehouse": "villa-pool-2",
  "/development-os/site-reports": "project-aerial",
  "/development-os/schedule": "project-aerial",
  "/development-os/boq": "villa-pool-2",
  "/development-os/drawings": "villa-pool-2",
  "/development-os/ai-agents": "villa-courtyard",
  "/development-os/agents": "villa-courtyard",
};

export function pageBand(pathname: string): string | null {
  const name = BANDS[pathname.replace(/\/+$/, "")];
  return name ? `/os/bands/${name}.webp` : null;
}
