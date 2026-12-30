/**
 * Who may open which part of /dashboard. One list for the menu, the command
 * palette and the pages themselves (see `sectionGate`), so a page that a role
 * cannot open is not offered to it either.
 *
 * `key` is a cabinet of the "who sees what" matrix ("finance"), which an
 * administrator can change per role, or a permission ("utilities.read").
 * The longest matching prefix wins.
 */
export interface PageRule {
  prefix: string;
  key: string;
}

export const PAGE_RULES: readonly PageRule[] = [
  { prefix: "/dashboard/owner-statements", key: "owner_statement" },
  { prefix: "/dashboard/finance", key: "finance" },
  { prefix: "/dashboard/finance/statements", key: "owner_statement" },
  { prefix: "/dashboard/finance/disputes", key: "owner_statement" },
  { prefix: "/dashboard/finance/transparency", key: "owner_statement" },
  { prefix: "/dashboard/payments", key: "finance" },
  { prefix: "/dashboard/payroll", key: "payroll" },
  { prefix: "/dashboard/payroll/new", key: "finance.write" },
  { prefix: "/dashboard/payroll/benefits", key: "finance.write" },
  { prefix: "/dashboard/payroll/settings", key: "finance.write" },
  { prefix: "/dashboard/owners", key: "owners" },
  { prefix: "/dashboard/shares", key: "owners" },
  { prefix: "/dashboard/owner-intelligence", key: "owners" },
  { prefix: "/dashboard/owner-stays", key: "owner_stay.read" },
  { prefix: "/dashboard/projects", key: "projects" },
  { prefix: "/dashboard/villas", key: "villas" },
  { prefix: "/dashboard/bookings", key: "bookings" },
  { prefix: "/dashboard/bookings/rates", key: "pricing" },
  { prefix: "/dashboard/channels", key: "channels" },
  { prefix: "/dashboard/guests", key: "guests" },
  { prefix: "/dashboard/availability", key: "availability" },
  { prefix: "/dashboard/front-office", key: "front_office" },
  { prefix: "/dashboard/concierge", key: "service_request.read" },
  { prefix: "/dashboard/guest-ai", key: "guest_ai.read" },
  { prefix: "/dashboard/guest-services", key: "guest_services.read" },
  { prefix: "/dashboard/guest-stays", key: "guest_stay.read" },
  { prefix: "/dashboard/guest-stays/security", key: "guest_stay_security.read" },
  { prefix: "/dashboard/guest-journey", key: "guest_journey.read" },
  { prefix: "/dashboard/readiness", key: "readiness.read" },
  { prefix: "/dashboard/villa-guides", key: "villa_guide.read" },
  { prefix: "/dashboard/operations", key: "operations" },
  { prefix: "/dashboard/operations/housekeeping", key: "housekeeping" },
  { prefix: "/dashboard/operations/maintenance", key: "maintenance" },
  { prefix: "/dashboard/operations/service-requests", key: "service_request.read" },
  { prefix: "/dashboard/housekeeping", key: "housekeeping" },
  { prefix: "/dashboard/maintenance-intelligence", key: "maintenance_intelligence.read" },
  { prefix: "/dashboard/service-fulfilment", key: "service_fulfilment.read" },
  { prefix: "/dashboard/utilities", key: "utilities.read" },
  { prefix: "/dashboard/inventory", key: "inventory" },
  { prefix: "/dashboard/inventory/prices", key: "procurement.read" },
  { prefix: "/dashboard/procurement", key: "procurement" },
  { prefix: "/dashboard/pricing", key: "pricing" },
  { prefix: "/dashboard/direct-bookings", key: "direct_booking.read" },
  { prefix: "/dashboard/ai", key: "ai.read" },
  { prefix: "/dashboard/ai-drafts", key: "ai.read" },
  { prefix: "/dashboard/documents", key: "documents" },
  { prefix: "/dashboard/compliance", key: "documents" },
  { prefix: "/dashboard/integrations", key: "integrations" },
  { prefix: "/dashboard/jobs", key: "jobs.read" },
  { prefix: "/dashboard/audit", key: "audit" },
  { prefix: "/dashboard/security", key: "security" },
  { prefix: "/dashboard/system", key: "system" },
  { prefix: "/dashboard/billing", key: "billing.read" },
  { prefix: "/dashboard/setup", key: "users.write" },
  { prefix: "/dashboard/settings", key: "users" },
  { prefix: "/dashboard/settings/integrations", key: "integrations" },
  { prefix: "/dashboard/settings/security", key: "auth_security.read" },
];

/** Matrix cabinet or permission that opens this address, null when any staff member may. */
export function accessKeyFor(href: string): string | null {
  let best: PageRule | null = null;
  for (const rule of PAGE_RULES) {
    if (href !== rule.prefix && !href.startsWith(`${rule.prefix}/`) && !href.startsWith(`${rule.prefix}?`)) continue;
    if (!best || rule.prefix.length > best.prefix.length) best = rule;
  }
  return best?.key ?? null;
}
