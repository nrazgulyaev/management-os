/**
 * Management OS navigation.
 *
 * Ten sections in the rail; the pages of the open section are tabs above the
 * content. Up to six pages a section are used daily and always visible; the
 * rest carry `more: true` and sit behind "More". Every page of the previous
 * fourteen-group menu is still listed here: the command palette, the phone
 * menu and the rail all read this one tree.
 *
 * Icons are string keys into `src/components/dashboard/icons.tsx`, because
 * component references cannot cross from server to client.
 */

import type { IconKey } from "@/components/dashboard/icons";

export interface DashboardNavItem {
  href: string;
  label: string;
  badge?: string;
  /** Used now and then: listed behind "More" in the section tabs. */
  more?: boolean;
}

export interface DashboardNavGroup {
  /** Section name, shown under its icon in the rail. */
  title: string;
  icon?: IconKey;
  /** Pinned to the bottom of the rail. */
  end?: boolean;
  items: DashboardNavItem[];
}

export const MGMT_DASHBOARD_NAV: DashboardNavGroup[] = [
  {
    title: "Home",
    icon: "home",
    items: [
      { href: "/dashboard", label: "Overview" },
      { href: "/dashboard/attention", label: "Needs attention" },
      { href: "/dashboard/inbox", label: "Inbox" },
      { href: "/dashboard/tasks", label: "My tasks" },
      { href: "/dashboard/setup", label: "Setup guide", more: true },
    ],
  },
  {
    title: "Bookings",
    icon: "cal",
    items: [
      { href: "/dashboard/bookings", label: "Bookings" },
      { href: "/dashboard/bookings/calendar", label: "Calendar" },
      { href: "/dashboard/guests", label: "Guests" },
      { href: "/dashboard/availability", label: "Availability" },
      { href: "/dashboard/channels", label: "Channels" },
      { href: "/dashboard/bookings/sync", label: "Channel sync" },
      { href: "/dashboard/integrations", label: "Calendar links", more: true },
      { href: "/dashboard/integrations/conflicts", label: "Overlaps", more: true },
    ],
  },
  {
    title: "Front desk",
    icon: "people",
    items: [
      { href: "/dashboard/front-office", label: "Today" },
      { href: "/dashboard/front-office/arrivals", label: "Arrivals" },
      { href: "/dashboard/front-office/in-house", label: "In-house" },
      { href: "/dashboard/front-office/departures", label: "Departures" },
      { href: "/dashboard/concierge", label: "Concierge" },
      { href: "/dashboard/guest-services/orders", label: "Service orders" },
      { href: "/dashboard/readiness", label: "Villa readiness", more: true },
      { href: "/dashboard/villa-guides", label: "Villa guides", more: true },
      { href: "/dashboard/guest-services", label: "Guest services", more: true },
      { href: "/dashboard/guest-stays", label: "Guest stays", more: true },
      { href: "/dashboard/guest-stays/tokens", label: "Stay links", more: true },
      { href: "/dashboard/guest-stays/security", label: "Stay link security", more: true },
      { href: "/dashboard/front-office/watch", label: "Agent watch", more: true },
    ],
  },
  {
    title: "Operations",
    icon: "wrench",
    items: [
      { href: "/dashboard/operations", label: "Command center" },
      { href: "/dashboard/operations/tasks", label: "Tasks" },
      { href: "/dashboard/operations/housekeeping", label: "Housekeeping" },
      { href: "/dashboard/operations/linen", label: "Linen", more: true },
      { href: "/dashboard/operations/maintenance", label: "Repairs" },
      { href: "/dashboard/operations/inspections", label: "Inspections" },
      { href: "/dashboard/operations/service-requests", label: "Service requests" },
      { href: "/dashboard/operations/care", label: "Villa care", more: true },
      { href: "/dashboard/operations/preventive", label: "Preventive care", more: true },
      { href: "/dashboard/maintenance-intelligence", label: "Maintenance insights", more: true },
      { href: "/dashboard/maintenance-intelligence/risks", label: "Risk feed", more: true },
      { href: "/dashboard/maintenance-intelligence/templates", label: "Maintenance templates", more: true },
      { href: "/dashboard/operations/checklists", label: "Checklist templates", more: true },
      { href: "/dashboard/service-fulfilment", label: "Service jobs", more: true },
      { href: "/dashboard/utilities", label: "Utilities", more: true },
      { href: "/dashboard/utilities/month", label: "Meters and laundry", more: true },
      { href: "/dashboard/utilities/accounts", label: "Utility accounts", more: true },
      { href: "/dashboard/utilities/payments", label: "Utility bills", more: true },
      { href: "/dashboard/utilities/readings", label: "Meter readings", more: true },
    ],
  },
  {
    title: "Stock",
    icon: "pkg",
    items: [
      { href: "/dashboard/inventory", label: "Stock" },
      { href: "/dashboard/inventory/equipment", label: "Villa equipment" },
      { href: "/dashboard/procurement", label: "Purchases" },
      { href: "/dashboard/inventory/items", label: "Items" },
      { href: "/dashboard/inventory/suppliers", label: "Suppliers" },
      { href: "/dashboard/inventory/prices", label: "Supplier prices" },
      { href: "/dashboard/procurement/requests", label: "Purchase requests", more: true },
      { href: "/dashboard/procurement/orders", label: "Purchase orders", more: true },
      { href: "/dashboard/inventory/movements", label: "Movements", more: true },
    ],
  },
  {
    title: "Owners",
    icon: "building",
    items: [
      { href: "/dashboard/villas", label: "Villas" },
      { href: "/dashboard/owners", label: "Owners" },
      { href: "/dashboard/owners/agreements", label: "Agreements" },
      { href: "/dashboard/owners/threads", label: "Owner inbox" },
      { href: "/dashboard/owner-stays/requests", label: "Stay requests" },
      { href: "/dashboard/projects", label: "Projects" },
      { href: "/dashboard/owner-intelligence", label: "Owner insights", more: true },
      { href: "/dashboard/owner-stays", label: "Owner stays", more: true },
      { href: "/dashboard/owner-stays/policies", label: "Stay policies", more: true },
      { href: "/dashboard/owner-stays/finance-bridge", label: "Stay charges", more: true },
      { href: "/dashboard/shares", label: "Ownership shares", more: true },
      { href: "/dashboard/villas/handovers", label: "Incoming handovers", more: true },
    ],
  },
  {
    title: "Finance",
    icon: "receipt",
    items: [
      { href: "/dashboard/finance", label: "Finance" },
      { href: "/dashboard/finance/statements", label: "Owner statements" },
      { href: "/dashboard/finance/balances", label: "Owner balances" },
      { href: "/dashboard/finance/payouts", label: "Owner payouts" },
      { href: "/dashboard/finance/expenses", label: "Expenses" },
      { href: "/dashboard/payments", label: "Payments" },
      { href: "/dashboard/payroll", label: "Payroll", more: true },
      { href: "/dashboard/finance/service-charge", label: "Service charge", more: true },
      { href: "/dashboard/finance/reports", label: "Financial reports", more: true },
      { href: "/dashboard/finance/taxes", label: "Taxes", more: true },
      { href: "/dashboard/finance/split", label: "Owners and us", more: true },
      { href: "/dashboard/finance/pools", label: "Rental pools", more: true },
      { href: "/dashboard/finance/management-pnl", label: "Our profit", more: true },
      { href: "/dashboard/finance/owner-terms", label: "Owner schemes", more: true },
      { href: "/dashboard/finance/periods", label: "Statement periods", more: true },
      { href: "/dashboard/finance/payout-matching", label: "Platform payouts", more: true },
      { href: "/dashboard/finance/disputes", label: "Owner disputes", more: true },
      { href: "/dashboard/finance/transparency", label: "Statement transparency", more: true },
      { href: "/dashboard/finance/material-usage", label: "Material usage", more: true },
    ],
  },
  {
    title: "Revenue",
    icon: "chart",
    items: [
      { href: "/dashboard/pricing", label: "Prices" },
      { href: "/dashboard/bookings/rates", label: "Rate plans" },
      { href: "/dashboard/direct-bookings", label: "Direct bookings" },
      { href: "/dashboard/direct-bookings/site", label: "Booking site" },
      { href: "/dashboard/guest-journey", label: "Guest journey" },
    ],
  },
  {
    title: "Assistants",
    icon: "sparkles",
    items: [
      { href: "/dashboard/ai", label: "AI assistants" },
      { href: "/dashboard/documents", label: "Documents" },
      { href: "/dashboard/compliance", label: "Compliance" },
    ],
  },
  {
    title: "Settings",
    icon: "cog",
    end: true,
    items: [
      { href: "/dashboard/settings", label: "Settings" },
      { href: "/dashboard/billing", label: "Billing" },
      { href: "/dashboard/integrations/automation", label: "Automation" },
      { href: "/dashboard/notifications", label: "Notifications" },
      { href: "/dashboard/security", label: "Security" },
      { href: "/dashboard/audit", label: "Audit log" },
      { href: "/dashboard/finance/statement-settings", label: "Statement settings", more: true },
      { href: "/dashboard/operations/turnover-policy", label: "Check-in and check-out times", more: true },
      { href: "/dashboard/operations/identity-retention", label: "Guest ID retention", more: true },
      { href: "/dashboard/payments/webhooks", label: "Payment webhooks", more: true },
      { href: "/dashboard/security/auth", label: "Authentication", more: true },
      { href: "/dashboard/jobs", label: "Background jobs", more: true },
      { href: "/dashboard/system/health", label: "System health", more: true },
    ],
  },
];
