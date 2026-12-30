import type { RoleKey } from "@/features/auth/permission-matrix";

/**
 * Sections each Management OS role works in every day. They fill the rail;
 * every other section stays one click away under "More". This is about focus,
 * not access: what a role may open is decided by the keystone matrix.
 * Roles that run the whole business (administrator, director, operations
 * manager) are absent and see the full rail; phone roles never see it.
 */
export const ROLE_SECTIONS: Partial<Record<RoleKey, readonly string[]>> = {
  property_manager: ["Home", "Bookings", "Front desk", "Operations", "Stock", "Owners"],
  booking_manager: ["Home", "Bookings", "Front desk", "Revenue"],
  revenue_manager: ["Home", "Bookings", "Revenue", "Owners"],
  sales_manager: ["Home", "Bookings", "Revenue"],
  concierge: ["Home", "Bookings", "Front desk", "Operations"],
  housekeeping_supervisor: ["Home", "Operations", "Stock"],
  technician: ["Home", "Operations", "Stock"],
  procurement_manager: ["Home", "Stock", "Operations"],
  finance_manager: ["Home", "Finance", "Owners", "Bookings"],
  accountant: ["Home", "Finance", "Owners", "Stock"],
};

/**
 * Short menus for roles that need only part of a section. Pages left out of
 * the list still open by link; access is decided in `page-access.ts`.
 */
export const ROLE_MENU: Partial<Record<RoleKey, readonly string[]>> = {
  concierge: [
    "/dashboard",
    "/dashboard/attention",
    "/dashboard/inbox",
    "/dashboard/tasks",
    "/dashboard/bookings",
    "/dashboard/bookings/calendar",
    "/dashboard/guests",
    "/dashboard/availability",
    "/dashboard/front-office",
    "/dashboard/front-office/arrivals",
    "/dashboard/front-office/in-house",
    "/dashboard/front-office/departures",
    "/dashboard/concierge",
    "/dashboard/guest-services/orders",
    "/dashboard/readiness",
    "/dashboard/villa-guides",
    "/dashboard/guest-stays",
    "/dashboard/operations/tasks",
    "/dashboard/operations/service-requests",
    "/dashboard/notifications",
  ],
};

/** Union over the person's roles; null means "every page the person may open". */
export function shortMenu(roles: readonly string[]): Set<string> | null {
  const lists = roles.map((r) => ROLE_MENU[r as RoleKey]);
  if (lists.length === 0 || lists.some((l) => !l)) return null;
  return new Set(lists.flatMap((l) => [...l!]));
}

/** Technical pages a role may open but does not need in its menu. */
export const ROLE_HIDDEN: Partial<Record<RoleKey, readonly string[]>> = {
  operations_manager: ["/dashboard/jobs", "/dashboard/payments/webhooks", "/dashboard/security/auth"],
};

/** Hidden only when every role of the person hides the page. */
export function hiddenInMenu(roles: readonly string[], href: string): boolean {
  return roles.length > 0 && roles.every((r) => ROLE_HIDDEN[r as RoleKey]?.includes(href));
}

/** Union over the person's roles; null means "show everything". */
export function focusSections(roles: readonly string[]): Set<string> | null {
  if (roles.length === 0) return null;
  const out = new Set<string>();
  for (const role of roles) {
    const sections = ROLE_SECTIONS[role as RoleKey];
    if (!sections) return null;
    for (const s of sections) out.add(s);
  }
  return out;
}
