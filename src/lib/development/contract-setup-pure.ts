/**
 * Contract templates (how a sale price is split into component contracts)
 * and payment schemes (when the buyer pays what %). Validation + the standard
 * Bali set. Pure: shared by server actions, the setup UI and tests.
 *
 * Template rules mirror splitContractAcrossComponents():
 *   - at most one "remainder" component (gets total minus the others);
 *   - without a remainder the percents must add up to exactly 100 — we store
 *     the LAST component as the remainder so rounding never breaks the split.
 * Scheme rules: payment percents add up to 100; the last payment is final.
 */

export const COMPONENT_TYPES = [
  "leasehold_agreement",
  "construction_management",
  "service_fee",
  "completed_leasehold",
  "vat",
] as const;
export type ComponentType = (typeof COMPONENT_TYPES)[number];

export const COMPONENT_TYPE_LABEL: Record<ComponentType, string> = {
  leasehold_agreement: "Leasehold agreement",
  construction_management: "Construction management",
  service_fee: "Service fee",
  completed_leasehold: "Completed leasehold",
  vat: "VAT",
};

export const TAX_BEARERS = ["buyer", "seller", "split"] as const;
export type TaxBearer = (typeof TAX_BEARERS)[number];

export const APPLICABLE_TO = ["off_plan", "completed_villa", "both"] as const;
export type ApplicableTo = (typeof APPLICABLE_TO)[number];

export const TRIGGER_TYPES = [
  "on_signing",
  "days_after_signing",
  "construction_progress_pct",
  "days_after_previous",
  "on_handover",
  "days_after_handover",
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const TRIGGER_LABEL: Record<TriggerType, string> = {
  on_signing: "On signing",
  days_after_signing: "Days after signing",
  construction_progress_pct: "At construction progress %",
  days_after_previous: "Days after previous payment",
  on_handover: "On handover",
  days_after_handover: "Days after handover",
};

/** Triggers that need a number, and its allowed range. */
export const TRIGGER_VALUE: Partial<Record<TriggerType, { label: string; min: number; max: number }>> = {
  days_after_signing: { label: "days", min: 0, max: 3650 },
  construction_progress_pct: { label: "% built", min: 1, max: 100 },
  days_after_previous: { label: "days", min: 0, max: 3650 },
  days_after_handover: { label: "days", min: 0, max: 3650 },
};

export type ComponentInput = {
  name: string;
  componentType: ComponentType;
  /** null = remainder (total minus the other components). */
  percent: number | null;
  taxRate: number;
  taxBearer: TaxBearer;
  /** Seller's share of the tax when taxBearer = split (0–100). */
  splitPercent?: number | null;
  description?: string | null;
};

export type TemplateInput = {
  name: string;
  description?: string | null;
  applicableTo: ApplicableTo;
  components: ComponentInput[];
};

export type NormalizedComponent = {
  sequence: number;
  componentName: string;
  componentType: ComponentType;
  defaultAmountFormula: "percent_of_total" | "computed_remainder";
  defaultPercentValue: number | null;
  defaultTaxRate: number;
  defaultTaxBearer: TaxBearer;
  defaultSplitPercent: number | null;
  description: string | null;
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const EPS = 1e-6;
const clean = (s: string | null | undefined) => (s ?? "").trim();

export function validateTemplate(
  input: TemplateInput,
): Result<{ name: string; description: string | null; applicableTo: ApplicableTo; components: NormalizedComponent[] }> {
  const name = clean(input.name);
  if (!name) return { ok: false, error: "Template name is required." };
  if (name.length > 120) return { ok: false, error: "Template name is too long." };
  if (!APPLICABLE_TO.includes(input.applicableTo)) {
    return { ok: false, error: "Choose what the template applies to." };
  }
  const comps = input.components ?? [];
  if (comps.length === 0) return { ok: false, error: "Add at least one contract part." };
  if (comps.length > 6) return { ok: false, error: "At most 6 contract parts." };

  let remainderCount = 0;
  let sum = 0;
  for (const [i, c] of comps.entries()) {
    const label = `Part ${i + 1}`;
    if (!clean(c.name)) return { ok: false, error: `${label}: name is required.` };
    if (!COMPONENT_TYPES.includes(c.componentType)) return { ok: false, error: `${label}: choose a type.` };
    if (c.percent === null) {
      remainderCount += 1;
    } else if (!Number.isFinite(c.percent) || c.percent <= 0 || c.percent > 100) {
      return { ok: false, error: `${label}: share must be between 0 and 100%.` };
    } else {
      sum += c.percent;
    }
    if (!Number.isFinite(c.taxRate) || c.taxRate < 0 || c.taxRate > 100) {
      return { ok: false, error: `${label}: tax rate must be 0–100%.` };
    }
    if (!TAX_BEARERS.includes(c.taxBearer)) return { ok: false, error: `${label}: choose who pays the tax.` };
    if (c.taxBearer === "split") {
      const sp = c.splitPercent;
      if (sp === null || sp === undefined || !Number.isFinite(sp) || sp < 0 || sp > 100) {
        return { ok: false, error: `${label}: seller's share of the tax must be 0–100%.` };
      }
    }
  }
  if (remainderCount > 1) {
    return { ok: false, error: "Only one part can take the remainder." };
  }
  if (remainderCount === 1 && sum >= 100 - EPS) {
    return { ok: false, error: "The fixed shares already reach 100% — nothing is left for the remainder part." };
  }
  if (remainderCount === 0 && Math.abs(sum - 100) > EPS) {
    return { ok: false, error: `Shares add up to ${round(sum)}% — they must add up to 100% (or leave one part as "remainder").` };
  }

  const last = comps.length - 1;
  const components: NormalizedComponent[] = comps.map((c, i) => {
    const asRemainder = c.percent === null || (remainderCount === 0 && i === last);
    return {
      sequence: i + 1,
      componentName: clean(c.name),
      componentType: c.componentType,
      defaultAmountFormula: asRemainder ? "computed_remainder" : "percent_of_total",
      defaultPercentValue: asRemainder ? null : c.percent,
      defaultTaxRate: c.taxRate,
      defaultTaxBearer: c.taxBearer,
      defaultSplitPercent: c.taxBearer === "split" ? (c.splitPercent ?? null) : null,
      description: clean(c.description) || null,
    };
  });
  return {
    ok: true,
    value: { name, description: clean(input.description) || null, applicableTo: input.applicableTo, components },
  };
}

export type MilestoneInput = {
  name: string;
  triggerType: TriggerType;
  triggerValue?: number | null;
  percent: number;
  preInvoiceDays?: number;
  dueDays?: number;
};

export type SchemeInput = {
  name: string;
  description?: string | null;
  projectId?: string | null;
  milestones: MilestoneInput[];
};

export type NormalizedMilestone = {
  sequence: number;
  name: string;
  triggerType: TriggerType;
  triggerValue: number | null;
  collectionPercent: number;
  preInvoiceDaysBeforeTrigger: number;
  dueDaysAfterInvoice: number;
  isFinalPayment: boolean;
};

export function validateScheme(
  input: SchemeInput,
): Result<{ name: string; description: string | null; projectId: string | null; milestones: NormalizedMilestone[] }> {
  const name = clean(input.name);
  if (!name) return { ok: false, error: "Scheme name is required." };
  if (name.length > 120) return { ok: false, error: "Scheme name is too long." };
  const ms = input.milestones ?? [];
  if (ms.length === 0) return { ok: false, error: "Add at least one payment." };
  if (ms.length > 24) return { ok: false, error: "At most 24 payments." };
  let sum = 0;
  for (const [i, m] of ms.entries()) {
    const label = `Payment ${i + 1}`;
    if (!clean(m.name)) return { ok: false, error: `${label}: name is required.` };
    if (!TRIGGER_TYPES.includes(m.triggerType)) return { ok: false, error: `${label}: choose when it is due.` };
    const rule = TRIGGER_VALUE[m.triggerType];
    if (rule) {
      const v = m.triggerValue;
      if (v === null || v === undefined || !Number.isFinite(v) || v < rule.min || v > rule.max) {
        return { ok: false, error: `${label}: enter ${rule.label} (${rule.min}–${rule.max}).` };
      }
    }
    if (!Number.isFinite(m.percent) || m.percent <= 0 || m.percent > 100) {
      return { ok: false, error: `${label}: share must be between 0 and 100%.` };
    }
    for (const [k, v] of [["invoice lead days", m.preInvoiceDays], ["due days", m.dueDays]] as const) {
      if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > 365)) {
        return { ok: false, error: `${label}: ${k} must be a whole number 0–365.` };
      }
    }
    sum += m.percent;
  }
  if (Math.abs(sum - 100) > EPS) {
    return { ok: false, error: `Payments add up to ${round(sum)}% — they must add up to 100%.` };
  }
  const last = ms.length - 1;
  return {
    ok: true,
    value: {
      name,
      description: clean(input.description) || null,
      projectId: input.projectId || null,
      milestones: ms.map((m, i) => ({
        sequence: i + 1,
        name: clean(m.name),
        triggerType: m.triggerType,
        triggerValue: TRIGGER_VALUE[m.triggerType] ? (m.triggerValue ?? null) : null,
        collectionPercent: m.percent,
        preInvoiceDaysBeforeTrigger: m.preInvoiceDays ?? 7,
        dueDaysAfterInvoice: m.dueDays ?? 14,
        isFinalPayment: i === last,
      })),
    },
  };
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}

/** Standard Bali set — same structure as the demo seed (drizzle/seed). */
export const STANDARD_CONTRACT_TEMPLATES: readonly TemplateInput[] = [
  {
    name: "Off-plan three-part standard",
    description: "Standard Indonesian off-plan structure: leasehold + construction management + service fee.",
    applicableTo: "off_plan",
    components: [
      { name: "Leasehold agreement", componentType: "leasehold_agreement", percent: 10, taxRate: 10, taxBearer: "buyer", description: "Land rights for the lease tenure." },
      { name: "Construction management", componentType: "construction_management", percent: 60, taxRate: 11, taxBearer: "seller", description: "Construction execution, PPN borne by the seller." },
      { name: "Service fee", componentType: "service_fee", percent: null, taxRate: 10, taxBearer: "split", splitPercent: 50, description: "Pre-handover service. Remainder of the total." },
    ],
  },
  {
    name: "Completed leasehold standard",
    description: "Single-document leasehold transfer for completed villas.",
    applicableTo: "completed_villa",
    components: [
      { name: "Completed leasehold", componentType: "completed_leasehold", percent: 100, taxRate: 10, taxBearer: "buyer", description: "Transfer of leasehold rights at handover." },
    ],
  },
];

export const STANDARD_SALES_SCHEMES: readonly SchemeInput[] = [
  {
    name: "Scheme 30/40/25/5",
    description: "30% on signing · 40% at 60% construction · 25% one year after signing · 5% on handover.",
    milestones: [
      { name: "On signing", triggerType: "on_signing", percent: 30, preInvoiceDays: 7, dueDays: 14 },
      { name: "60% construction", triggerType: "construction_progress_pct", triggerValue: 60, percent: 40, preInvoiceDays: 7, dueDays: 14 },
      { name: "Pre-handover", triggerType: "days_after_signing", triggerValue: 365, percent: 25, preInvoiceDays: 7, dueDays: 14 },
      { name: "On handover", triggerType: "on_handover", percent: 5, preInvoiceDays: 7, dueDays: 7 },
    ],
  },
  {
    name: "Full payment on signing",
    description: "100% on signing — for completed villas or cash buyers.",
    milestones: [{ name: "On signing", triggerType: "on_signing", percent: 100, preInvoiceDays: 0, dueDays: 14 }],
  },
];
