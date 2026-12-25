import type { RoleKey } from "@/features/auth/permission-matrix";

/**
 * Sections each Management OS role works in every day. They fill the rail;
 * every other section stays one click away under "More". This is about focus,
 * not access: what a role may open is decided by the keystone matrix.
 * Roles that run the whole business (administrator, director, operations
 * manager) are absent and see the full rail.
 */
export const ROLE_SECTIONS: Partial<Record<RoleKey, readonly string[]>> = {
  property_manager: ["Home", "Bookings", "Front desk", "Operations", "Stock", "Owners"],
  booking_manager: ["Home", "Bookings", "Front desk", "Revenue"],
  revenue_manager: ["Home", "Bookings", "Revenue", "Owners"],
  sales_manager: ["Home", "Bookings", "Revenue"],
  concierge: ["Home", "Bookings", "Front desk", "Operations"],
  housekeeping_supervisor: ["Home", "Operations", "Stock"],
  housekeeper: ["Home", "Operations"],
  technician: ["Home", "Operations", "Stock"],
  security: ["Home", "Front desk", "Operations"],
  procurement_manager: ["Home", "Stock", "Operations"],
  finance_manager: ["Home", "Finance", "Owners", "Bookings"],
  accountant: ["Home", "Finance", "Owners"],
};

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
