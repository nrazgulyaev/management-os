/** What people type in the price windows, turned into what the actions store. */

/** "145.50" to 14550 cents. */
export function majorToMinor(major: string | number): number {
  return Math.round(Number(major) * 100);
}

/** 14550n to "145.5", for a field a person edits. */
export function minorToMajor(minor: bigint | null): string {
  return minor === null ? "" : String(Number(minor) / 100);
}

/** "Goes down", "percent", "15" to the stored change of a rule. */
export function ruleEffectFields(effect: string, unit: string, amount: string): Record<string, string | number> {
  if (effect === "close") return { modifierType: "stop_sell" };
  const signed = (effect === "down" ? -1 : 1) * Number(amount);
  return unit === "money"
    ? { modifierType: "fixed", modifierAmountMinor: majorToMinor(signed) }
    : { modifierType: "percent", modifierValueNumeric: Math.round(signed * 100) / 10_000 };
}

/** A code no one has to invent: "High season" to "high-season-k3f9". */
export function ruleSetCodeFrom(name: string, tail: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${slug || "rules"}-${tail}`;
}
