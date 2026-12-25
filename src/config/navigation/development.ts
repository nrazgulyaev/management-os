/** Development OS navigation. Same rules as `./management.ts`. */
import type { IconKey } from "@/components/dashboard/icons";
import type { DashboardNavGroup, DashboardNavItem } from "./management";

export type { DashboardNavGroup, DashboardNavItem };

const DEV = "/development-os";

export const DEV_DASHBOARD_NAV: DashboardNavGroup[] = [
  {
    title: "Home",
    icon: "home" as IconKey,
    items: [
      { href: `${DEV}`, label: "Overview" },
      { href: `${DEV}/cabinets/my-cabinet`, label: "My cabinet" },
      { href: `${DEV}/dashboard`, label: "Executive" },
      { href: `${DEV}/risk-radar`, label: "Risk radar" },
      { href: `${DEV}/reports`, label: "Reports" },
      { href: `${DEV}/digests`, label: "Digests" },
      { href: `${DEV}/executive/quarterly`, label: "Quarterly results", more: true },
      { href: `${DEV}/executive/ytd`, label: "Year to date", more: true },
      { href: `${DEV}/project-cycle`, label: "Project cycle", more: true },
      { href: `${DEV}/ai-drafts`, label: "AI drafts", more: true },
    ],
  },
  {
    title: "Projects",
    icon: "hammer" as IconKey,
    items: [
      { href: `${DEV}/projects`, label: "Projects" },
      { href: `${DEV}/schedule`, label: "Schedule" },
      { href: `${DEV}/site-reports`, label: "Site reports" },
      { href: `${DEV}/cabinets/qs#boq`, label: "BOQ" },
      { href: `${DEV}/punch-list`, label: "Punch list" },
      { href: `${DEV}/handovers`, label: "Handovers" },
      { href: `${DEV}/site-reports/photo-inbox`, label: "Photo inbox", more: true },
      { href: `${DEV}/boq/takeoff`, label: "Takeoff", more: true },
      { href: `${DEV}/feasibility`, label: "Feasibility", more: true },
      { href: `${DEV}/assets`, label: "Assets", more: true },
      { href: `${DEV}/asset-types`, label: "Asset types", more: true },
      { href: `${DEV}/knowledge`, label: "Knowledge base", more: true },
    ],
  },
  {
    title: "Sales",
    icon: "people" as IconKey,
    items: [
      { href: `${DEV}/sales`, label: "Sales" },
      { href: `${DEV}/sales/units`, label: "Unit board" },
      { href: `${DEV}/sales/deals`, label: "Deals" },
      { href: `${DEV}/buyers`, label: "Buyers" },
      { href: `${DEV}/reservations`, label: "Reservations" },
      { href: `${DEV}/contracts`, label: "Contracts" },
      { href: `${DEV}/sales/my-day`, label: "My day", more: true },
      { href: `${DEV}/sales/nurture`, label: "Follow-ups", more: true },
      { href: `${DEV}/installments`, label: "Installments", more: true },
      { href: `${DEV}/invoices`, label: "Buyer invoices", more: true },
      { href: `${DEV}/discounts`, label: "Discounts", more: true },
      { href: `${DEV}/selections`, label: "Buyer selections", more: true },
      { href: `${DEV}/residual-inventory`, label: "Unsold units", more: true },
      { href: `${DEV}/contracts/setup`, label: "Contract templates", more: true },
    ],
  },
  {
    title: "Purchasing",
    icon: "truck" as IconKey,
    items: [
      { href: `${DEV}/cabinets/procurement-manager`, label: "Procurement" },
      { href: `${DEV}/vendors`, label: "Vendors" },
      { href: `${DEV}/materials`, label: "Materials" },
      { href: `${DEV}/cabinets/warehouse-manager`, label: "Warehouse" },
      { href: `${DEV}/inventory/valuation`, label: "Stock valuation" },
      { href: `${DEV}/finance/commitments`, label: "Purchase orders" },
    ],
  },
  {
    title: "Finance",
    icon: "receipt" as IconKey,
    items: [
      { href: `${DEV}/finance`, label: "Finance" },
      { href: `${DEV}/finance/transactions`, label: "Transactions" },
      { href: `${DEV}/finance/budget`, label: "Budget" },
      { href: `${DEV}/finance/invoices`, label: "Supplier invoices" },
      { href: `${DEV}/finance/bank-accounts`, label: "Bank accounts" },
      { href: `${DEV}/finance/tax-reports`, label: "Tax reports" },
      { href: `${DEV}/finance/categories`, label: "Cost categories", more: true },
      { href: `${DEV}/finance/tax-types`, label: "Tax types", more: true },
      { href: `${DEV}/finance/shared-costs`, label: "Shared costs", more: true },
      { href: `${DEV}/finance/document-extractions`, label: "Document extractions", more: true },
      { href: `${DEV}/revenue-streams`, label: "Revenue streams", more: true },
    ],
  },
  {
    title: "Investors",
    icon: "briefcase" as IconKey,
    items: [
      { href: `${DEV}/investors`, label: "Investors" },
      { href: `${DEV}/investors/raise`, label: "Capital raise" },
      { href: `${DEV}/commitments`, label: "Commitments" },
      { href: `${DEV}/distributions`, label: "Distributions" },
      { href: `${DEV}/investor-updates`, label: "Updates" },
      { href: `${DEV}/data-rooms`, label: "Data rooms" },
    ],
  },
  {
    title: "Marketing",
    icon: "msg" as IconKey,
    items: [
      { href: `${DEV}/marketing/dashboard`, label: "Marketing" },
      { href: `${DEV}/marketing/lead-sources`, label: "Lead sources" },
      { href: `${DEV}/marketing/campaigns`, label: "Campaigns" },
      { href: `${DEV}/marketing/content`, label: "Content" },
      { href: `${DEV}/marketing/conversations`, label: "Conversations" },
      { href: `${DEV}/marketing/performance`, label: "Performance" },
    ],
  },
  {
    title: "Assistants",
    icon: "sparkles" as IconKey,
    items: [
      { href: `${DEV}/ai-agents`, label: "AI assistants" },
      { href: `${DEV}/ai-agents/inbox`, label: "Inbox" },
      { href: `${DEV}/ai-agents/daily-digest`, label: "Daily digest" },
      { href: `${DEV}/ai-agents/weekly-plan`, label: "Weekly plan" },
      { href: `${DEV}/ai-agents/memory`, label: "Project memory" },
      { href: `${DEV}/ai-agents/qs-cost-analyst`, label: "Cost analyst", more: true },
      { href: `${DEV}/ai-agents/procurement-analyst`, label: "Procurement analyst", more: true },
      { href: `${DEV}/ai-agents/tax-assistant`, label: "Tax assistant", more: true },
      { href: `${DEV}/ai-agents/marketing-assistant`, label: "Marketing assistant", more: true },
      { href: `${DEV}/ai-agents/executive-business`, label: "Executive business", more: true },
    ],
  },
  {
    title: "Team",
    icon: "building" as IconKey,
    items: [
      { href: `${DEV}/cabinets/project-manager`, label: "Project manager" },
      { href: `${DEV}/cabinets/site-supervisor`, label: "Site supervisor" },
      { href: `${DEV}/cabinets/qs`, label: "Cost analyst" },
      { href: `${DEV}/cabinets/cfo-accountant`, label: "CFO" },
      { href: `${DEV}/cabinets/sales-manager`, label: "Sales manager" },
      { href: `${DEV}/cabinets/marketing-staff`, label: "Marketing staff" },
    ],
  },
  {
    title: "Settings",
    icon: "cog" as IconKey,
    end: true,
    items: [
      { href: `${DEV}/settings`, label: "Settings" },
      { href: `${DEV}/platform`, label: "Platform" },
    ],
  },
];
