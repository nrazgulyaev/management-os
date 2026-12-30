/** Words and kinds of the service charge, shared by the server and the forms. */

export type ItemSource = "staff" | "costs" | "meter" | "fixed" | "per_villa" | "per_ac";
export type ItemCharge = "included" | "extra" | "off";
export type Split = "area" | "equal";
export type Utility = "electricity" | "water" | "gas";
export type Serves = "common" | "office";

export const UTILITY: Record<Utility, { name: string; unit: string }> = {
  electricity: { name: "Electricity", unit: "kWh" },
  water: { name: "Water", unit: "m³" },
  gas: { name: "Gas", unit: "m³" },
};
export const UTILITY_KEYS = Object.keys(UTILITY) as [Utility, ...Utility[]];
export const SERVES: Record<Serves, string> = { common: "Common areas", office: "Office" };
export const CHARGE: Record<ItemCharge, string> = { included: "In the service charge", extra: "Paid extra", off: "Not decided" };
export const SPLIT: Record<Split, string> = { area: "By square metres", equal: "Equally" };

/** Items whose price is set by hand, and what the price is for. */
export const PRICED = {
  fixed: "For the whole complex",
  per_villa: "Per villa",
  per_ac: "Per air conditioner",
} as const;
export type PricedSource = keyof typeof PRICED;
