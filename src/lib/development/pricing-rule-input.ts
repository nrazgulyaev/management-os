/**
 * Pure validation for a project's pricing rule (`pricing_rules`).
 *
 * A reservation locks the unit price computed from this rule, so without a
 * rule no reservation can be created. Prices come in as USD major units
 * (what a person types) and leave as minor units (cents) for storage.
 */

import type {
  EscalationFrequency,
  EscalationStartTrigger,
  PricingRuleType,
} from "@/lib/development/types/pricing";

export const PRICING_RULE_TYPES: PricingRuleType[] = ["manual", "time_based", "progress_based"];

/** Which escalation frequencies make sense for each rule type. */
export const FREQUENCIES_BY_TYPE: Record<PricingRuleType, EscalationFrequency[]> = {
  manual: [],
  time_based: ["monthly"],
  progress_based: ["per_5_progress_pct", "per_10_progress_pct", "per_milestone"],
};

export const START_TRIGGERS: EscalationStartTrigger[] = [
  "sales_start",
  "construction_start",
  "fixed_date",
];

const MAX_PRICE_USD = 100_000_000; // sanity cap: $100M per unit

export interface PricingRuleRawInput {
  ruleType: unknown;
  basePriceUsd: unknown;
  escalationPercent?: unknown;
  escalationFrequency?: unknown;
  escalationStartTrigger?: unknown;
  escalationStartValue?: unknown;
  ceilingPriceUsd?: unknown;
  notes?: unknown;
}

export interface PricingRuleValue {
  ruleType: PricingRuleType;
  basePriceUsdMinor: bigint;
  escalationPercent: number;
  escalationFrequency: EscalationFrequency | null;
  escalationStartTrigger: EscalationStartTrigger;
  escalationStartValue: string | null;
  ceilingPriceUsdMinor: bigint | null;
  notes: string | null;
}

export type PricingRuleCheck =
  | { ok: true; value: PricingRuleValue }
  | { ok: false; error: string };

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v.replace(/[,\s]/g, ""));
  return NaN;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function toMinor(usd: number): bigint {
  return BigInt(Math.round(usd * 100));
}

export function validatePricingRule(input: PricingRuleRawInput): PricingRuleCheck {
  const ruleType = str(input.ruleType) as PricingRuleType;
  if (!PRICING_RULE_TYPES.includes(ruleType)) {
    return { ok: false, error: "Choose a rule type." };
  }

  const base = num(input.basePriceUsd);
  if (!Number.isFinite(base) || base <= 0) {
    return { ok: false, error: "Base price must be greater than 0." };
  }
  if (base > MAX_PRICE_USD) {
    return { ok: false, error: "Base price looks too large — enter USD, not cents or IDR." };
  }

  let escalationPercent = 0;
  let escalationFrequency: EscalationFrequency | null = null;
  if (ruleType !== "manual") {
    escalationPercent = num(input.escalationPercent);
    if (!Number.isFinite(escalationPercent) || escalationPercent <= 0 || escalationPercent > 100) {
      return { ok: false, error: "Escalation step must be between 0 and 100%." };
    }
    const freq = str(input.escalationFrequency) as EscalationFrequency;
    const allowed = FREQUENCIES_BY_TYPE[ruleType];
    escalationFrequency = allowed.includes(freq) ? freq : (allowed[0] ?? null);
  }

  const trigger = (str(input.escalationStartTrigger) || "sales_start") as EscalationStartTrigger;
  if (!START_TRIGGERS.includes(trigger)) {
    return { ok: false, error: "Choose when escalation starts." };
  }
  let escalationStartValue: string | null = null;
  if (ruleType === "time_based" && trigger === "fixed_date") {
    const d = str(input.escalationStartValue);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) {
      return { ok: false, error: "Pick the date escalation starts from." };
    }
    escalationStartValue = d;
  }

  let ceilingPriceUsdMinor: bigint | null = null;
  const ceilingRaw = input.ceilingPriceUsd;
  if (ruleType !== "manual" && ceilingRaw !== undefined && ceilingRaw !== null && str(String(ceilingRaw)) !== "") {
    const ceiling = num(ceilingRaw);
    if (!Number.isFinite(ceiling) || ceiling < base) {
      return { ok: false, error: "Ceiling price must be at least the base price." };
    }
    if (ceiling > MAX_PRICE_USD) {
      return { ok: false, error: "Ceiling price looks too large — enter USD." };
    }
    ceilingPriceUsdMinor = toMinor(ceiling);
  }

  const notes = str(input.notes);
  if (notes.length > 500) return { ok: false, error: "Notes must be 500 characters or fewer." };

  return {
    ok: true,
    value: {
      ruleType,
      basePriceUsdMinor: toMinor(base),
      escalationPercent: Math.round(escalationPercent * 10_000) / 10_000,
      escalationFrequency,
      escalationStartTrigger: trigger,
      escalationStartValue,
      ceilingPriceUsdMinor,
      notes: notes || null,
    },
  };
}

/**
 * Converts what the person typed in the reservation-fee box (USD major units)
 * to minor units for submit. Returns null for anything that isn't a positive
 * amount, so the server's validation reports it.
 */
export function usdMajorToMinorString(raw: unknown): string | null {
  const n = num(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(Math.round(n * 100));
}
