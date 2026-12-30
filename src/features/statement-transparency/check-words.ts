import type { StatementGroupKey } from "./grouping-pure";
import type { WarningType } from "./reconciliation-pure";

/** What a check found, in words for the finance team: what is wrong and what to do. */
export const CHECK_WORDS: Record<WarningType, { title: string; text: string }> = {
  pending_direct_booking_revenue: { title: "Income of a direct booking is not in finance yet", text: "The guest stayed in this month, but the booking was not added to finance. Add it, then make the statement again." },
  pending_guest_service_revenue: { title: "A guest service is not in finance yet", text: "It was done in this month. Close its bill, then make the statement again." },
  pending_owner_stay_charge: { title: "The owner's own stay is not charged yet", text: "The stay was approved with a charge, but the charge is not in finance." },
  pending_material_usage_charge: { title: "Supplies used on a job are not in the costs yet", text: "Look at the supplies used on jobs, add them, then make the statement again." },
  pending_service_fulfilment_bridge: { title: "The bill for a guest service is not in the costs yet", text: "Close the job with its bill, then make the statement again." },
  locked_period_skipped: { title: "Something came after the month was closed", text: "It could not be added to a closed month. Add it by hand to an open one." },
  missing_statement_line: { title: "A record of the month is not in the statement", text: "Make the statement again so that it is counted." },
  missing_source_trace: { title: "A line was written by hand", text: "It is not linked to a booking, a cost or a fee. Check that the owner will understand it." },
  unallocated_expense: { title: "A cost is not charged to any owner", text: "Choose who pays it in Expenses, then make the statement again." },
  negative_payout: { title: "The owner ends the month in the red", text: "Costs were higher than income. Tell the owner before you send the statement." },
  currency_mismatch: { title: "Lines are in different currencies", text: "Amounts in different currencies are not added up. Check that nothing is missing in the total." },
  stale_projection: { title: "The explanation is older than the statement", text: "Check the statement again to bring it up to date." },
  manual_review_required: { title: "Someone asked to look at this statement", text: "Look through it before you approve it." },
  duplicate_source_risk: { title: "The same record may be counted twice", text: "Two lines come from one booking or cost. Take one of them away." },
  other: { title: "Something to look at", text: "Look through the statement before you approve it." },
};

export const checkWords = (type: string) => CHECK_WORDS[type as WarningType] ?? CHECK_WORDS.other;

/** The parts a statement is explained by, in the words of this section. */
export const PART_WORDS: Record<StatementGroupKey, string> = {
  direct_booking_revenue: "Direct bookings",
  ota_revenue: "Bookings from platforms",
  guest_service_revenue: "Guest services",
  owner_stay_charges: "The owner's own stays",
  maintenance_charges: "Repairs and care",
  utility_charges: "Utilities",
  inventory_charges: "Supplies",
  service_fulfilment_costs: "Costs of guest services",
  management_fees: "Our management fee",
  taxes: "Taxes",
  reserves: "Put aside for repairs",
  payouts: "Payouts",
  adjustments: "Corrections",
  other: "Other",
};

/** Where a line of a statement comes from. */
export const SOURCE_WORDS: Record<string, string> = {
  bookings: "Booking",
  dev_transactions: "Cost of the complex",
  service_charge_bills: "Service charge",
  revenue_lines: "Other income",
  fee_lines: "Fee",
  expense_lines: "Cost",
  expense_allocations: "Part of a shared cost",
  tax_lines: "Tax",
  owner_tax_rules: "Owner's tax",
  reserve_movements: "Reserve",
  management_fee_lines: "Management fee",
  management_fee_rules: "Management fee",
  org_statement_settings: "Statement settings",
  org_statement_custom_deductions: "Statement settings",
};
