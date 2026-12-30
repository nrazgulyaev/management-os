/**
 * Staff roles offered by the "Add employee" form, per product.
 *
 * Management OS and Development OS are sold to different companies, so each
 * product shows only its own roles. Each option maps onto the two existing
 * role systems:
 *   - internalRole → user_roles (the permission matrix; hospitality roles),
 *   - cabinetRole  → app_user_roles (Development OS cabinets).
 * "Company administrator" grants the `super_admin` role key, which since
 * #367 means ORGANISATION admin (platform power additionally needs the
 * platform allowlist).
 *
 * Pure module — safe for client components.
 */
import type { ProductSlug } from "@/lib/products";

export interface StaffRoleOption {
  /** Stable option id submitted by the form. */
  key: string;
  label: string;
  description: string;
  internalRole: string | null;
  cabinetRole: string | null;
  /** Only an organisation admin may grant this option. */
  adminOnly?: boolean;
}

/** The first seven make up a small villa company; the rest are for bigger teams. */
export const MGMT_STAFF_ROLES: readonly StaffRoleOption[] = [
  { key: "company_admin", label: "Company administrator", description: "The head of the company: sees and changes everything, approves payouts, adds staff.", internalRole: "super_admin", cabinetRole: "admin", adminOnly: true },
  { key: "operations_manager", label: "General manager", description: "Runs the villas: bookings, tasks, repairs, purchases, suppliers and platforms. Sees salaries, does not change them.", internalRole: "operations_manager", cabinetRole: null },
  { key: "accountant", label: "Accountant", description: "Expenses, taxes, salaries and purchases. Prepares owner statements; the administrator approves them.", internalRole: "accountant", cabinetRole: null },
  { key: "concierge", label: "Concierge / reception", description: "Check-in, check-out, guest requests, services and messages.", internalRole: "concierge", cabinetRole: null },
  { key: "housekeeper", label: "Cleaner", description: "Phone app only: today's villas, checklists, photos.", internalRole: "housekeeper", cabinetRole: null },
  { key: "groundskeeper", label: "Gardener and pools", description: "Phone app only: pools, gardens and common areas.", internalRole: "groundskeeper", cabinetRole: null },
  { key: "security", label: "Guard", description: "Phone app only: who arrives and leaves today, reporting problems.", internalRole: "security", cabinetRole: null },
  { key: "director", label: "Director", description: "Sees the whole business: finance, operations, owners, reports.", internalRole: "director", cabinetRole: null },
  { key: "property_manager", label: "Villa manager", description: "Manages assigned villas: guests, tasks, readiness, owners.", internalRole: "property_manager", cabinetRole: null },
  { key: "booking_manager", label: "Reservations manager", description: "Bookings, calendars and channels (Airbnb, Booking.com…).", internalRole: "booking_manager", cabinetRole: null },
  { key: "revenue_manager", label: "Revenue manager", description: "Rates, pricing and revenue reports.", internalRole: "revenue_manager", cabinetRole: null },
  { key: "housekeeping_supervisor", label: "Housekeeping supervisor", description: "Plans and checks cleaning and turnovers.", internalRole: "housekeeping_supervisor", cabinetRole: null },
  { key: "technician", label: "Technician", description: "Maintenance and repair tasks, equipment and meters.", internalRole: "technician", cabinetRole: null },
  { key: "finance_manager", label: "Finance manager", description: "Owner statements, payouts, expenses.", internalRole: "finance_manager", cabinetRole: null },
  { key: "procurement_manager", label: "Procurement", description: "Purchasing and inventory.", internalRole: "procurement_manager", cabinetRole: null },
  { key: "sales_manager", label: "Sales manager", description: "Direct bookings and guest sales.", internalRole: "sales_manager", cabinetRole: null },
];

export const DEV_STAFF_ROLES: readonly StaffRoleOption[] = [
  { key: "company_admin", label: "Company administrator", description: "Full access to everything in your company, including adding staff.", internalRole: "super_admin", cabinetRole: "admin", adminOnly: true },
  { key: "executive_ceo", label: "CEO / executive", description: "Portfolio overview, investors and finance.", internalRole: null, cabinetRole: "executive_ceo" },
  { key: "project_manager", label: "Project manager", description: "Runs projects: schedule, budget, contractors.", internalRole: null, cabinetRole: "project_manager" },
  { key: "site_supervisor", label: "Site supervisor", description: "Site reports, progress, quality checks.", internalRole: null, cabinetRole: "site_supervisor" },
  { key: "qs_analyst", label: "Quantity surveyor", description: "Estimates, BOQ and cost control.", internalRole: null, cabinetRole: "qs_analyst" },
  { key: "procurement_manager", label: "Procurement", description: "Purchase requests and orders.", internalRole: null, cabinetRole: "procurement_manager" },
  { key: "warehouse_manager", label: "Warehouse", description: "Materials and stock on site.", internalRole: null, cabinetRole: "warehouse_manager" },
  { key: "cfo_accountant", label: "CFO / accountant", description: "Finance, investor money, ledgers.", internalRole: null, cabinetRole: "cfo_accountant" },
  { key: "sales_manager", label: "Sales manager", description: "Units, buyers, reservations and contracts.", internalRole: null, cabinetRole: "sales_manager" },
  { key: "marketing_staff", label: "Marketing", description: "Leads and campaigns.", internalRole: null, cabinetRole: "marketing_staff" },
];

export function staffRolesFor(product: ProductSlug): readonly StaffRoleOption[] {
  return product === "dev" ? DEV_STAFF_ROLES : MGMT_STAFF_ROLES;
}

export function findStaffRole(product: ProductSlug, key: string): StaffRoleOption | null {
  return staffRolesFor(product).find((r) => r.key === key) ?? null;
}

/** Temporary passwords: ≥ 12 chars with upper, lower and a digit. */
export function isAcceptableTempPassword(pw: string): boolean {
  return pw.length >= 12 && /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw);
}

/** Human label for an invitation / grant carrying the two role keys. */
export function staffRoleLabel(internalRole: string | null, cabinetRole: string | null): string {
  for (const list of [MGMT_STAFF_ROLES, DEV_STAFF_ROLES]) {
    const hit = list.find(
      (r) => r.internalRole === internalRole && r.cabinetRole === cabinetRole,
    );
    if (hit) return hit.label;
  }
  const key = cabinetRole ?? internalRole ?? "team member";
  return key.replace(/_/g, " ");
}

/**
 * First-login password change: a login created with a temporary password
 * carries `app_metadata.must_change_password = true` (app_metadata is only
 * writable with the service role, so the user cannot clear it without
 * actually setting a new password).
 */
export function mustChangePassword(
  user: { app_metadata?: Record<string, unknown> | null } | null | undefined,
): boolean {
  return user?.app_metadata?.must_change_password === true;
}

/** Readable temporary password from random bytes: Xxxx-xxxx-xxxx-99 style. */
export function formatTempPassword(bytes: Uint8Array): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const pick = (set: string, b: number) => set[b % set.length];
  const b = Array.from(bytes);
  while (b.length < 14) b.push(0);
  const word = (i: number) =>
    pick(upper, b[i]) + pick(lower, b[i + 1]) + pick(lower, b[i + 2]) + pick(lower, b[i + 3]);
  return `${word(0)}-${word(4)}-${word(8)}-${pick(digits, b[12])}${pick(digits, b[13])}`;
}
