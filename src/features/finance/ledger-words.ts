import { humanize } from "@/lib/display";

/** Plain names for the kinds of lines written into the accounts by hand or by other parts of the system. */

export const INCOME_KINDS: Record<string, string> = {
  nightly: "Nights",
  cleaning_fee: "Cleaning fee",
  extra_guest_fee: "Extra guest",
  early_checkin: "Early check-in",
  late_checkout: "Late check-out",
  transfer: "Transfer",
  breakfast: "Breakfast",
  massage: "Massage",
  laundry: "Laundry",
  damage_recovery: "Damage paid by a guest",
  other: "Other",
};
const INCOME_BY_SYSTEM: Record<string, string> = {
  accommodation: "Nights",
  direct_booking_accommodation: "Nights, booked directly",
  guest_service: "Guest services",
};

export const FEE_KINDS: Record<string, string> = {
  ota_commission: "Commission of a booking platform",
  payment_processing: "Card and payment fee",
  bank_fee: "Bank fee",
  currency_conversion: "Currency exchange",
  agent_commission: "Commission of an agent",
  manager_commission: "Commission of a manager",
  platform_subscription: "Subscription",
  other: "Other",
};

export const TAX_KINDS: Record<string, string> = {
  local_hospitality_tax: "Hotel tax (PBJT)",
  vat: "VAT (PPN)",
  income_tax_reserve: "Set aside for income tax",
  withholding_tax: "Withholding tax (PPh)",
  platform_collected_tax: "Taken by a booking platform",
  other: "Other",
};

export const RESERVE_KINDS: Record<string, string> = {
  renovation: "Renovation",
  depreciation: "Wear and tear",
  ffe: "Furniture and equipment",
  maintenance: "Repairs",
  tax: "Taxes",
  emergency: "Emergency",
  other: "Other",
};

export const RESERVE_MOVES = {
  contribution: "Put aside",
  release: "Taken out",
  adjustment: "Correction",
} as const;

const said = (map: Record<string, string>) => (key: string) => map[key] ?? String(humanize(key));
export const incomeKind = said({ ...INCOME_BY_SYSTEM, ...INCOME_KINDS });
export const feeKind = said(FEE_KINDS);
export const taxKind = said(TAX_KINDS);
export const reserveKind = said(RESERVE_KINDS);

/** How a management fee is counted. Older records may hold other ways, which statements do not count. */
export const FEE_MODELS = {
  percent_of_gross: "Percent of all income",
  percent_of_net: "Percent of what is left after costs",
  fixed_monthly: "Same sum every month",
} as const;
