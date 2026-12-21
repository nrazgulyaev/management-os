/**
 * Inspections — PURE logic (no I/O): template validation, default villa
 * template, scoring, completion rules, inspect-time buffer.
 */

export const ITEM_SEVERITIES = ["minor", "major", "critical"] as const;
export type ItemSeverity = (typeof ITEM_SEVERITIES)[number];
export const ITEM_RESULTS = ["pending", "pass", "fail", "na"] as const;
export type ItemResult = (typeof ITEM_RESULTS)[number];

export const SEVERITY_WEIGHT: Record<ItemSeverity, number> = { minor: 1, major: 2, critical: 4 };
/** Minimum weighted score (percent) for an inspection to pass. */
export const PASS_THRESHOLD_PCT = 90;
export const MAX_TEMPLATE_ITEMS = 200;

export interface TemplateItemInput {
  area: string;
  label: string;
  severity: ItemSeverity;
  photoRequired: boolean;
}

export function validateTemplateItems(
  raw: unknown,
): { ok: true; items: TemplateItemInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "Items must be a list." };
  if (raw.length === 0) return { ok: false, error: "Add at least one item." };
  if (raw.length > MAX_TEMPLATE_ITEMS) return { ok: false, error: `At most ${MAX_TEMPLATE_ITEMS} items.` };
  const items: TemplateItemInput[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as Record<string, unknown> | null;
    const area = typeof r?.area === "string" ? r.area.trim() : "";
    const label = typeof r?.label === "string" ? r.label.trim() : "";
    const severity = r?.severity as ItemSeverity;
    if (!area || area.length > 80) return { ok: false, error: `Item ${i + 1}: area is required (max 80 chars).` };
    if (!label || label.length > 200) return { ok: false, error: `Item ${i + 1}: label is required (max 200 chars).` };
    if (!ITEM_SEVERITIES.includes(severity)) return { ok: false, error: `Item ${i + 1}: severity must be minor, major or critical.` };
    const key = `${area.toLowerCase()}|${label.toLowerCase()}`;
    if (seen.has(key)) return { ok: false, error: `Item ${i + 1}: "${area} / ${label}" is duplicated.` };
    seen.add(key);
    items.push({ area, label, severity, photoRequired: r?.photoRequired === true });
  }
  return { ok: true, items };
}

const D = (area: string, label: string, severity: ItemSeverity = "major", photoRequired = false): TemplateItemInput => ({
  area, label, severity, photoRequired,
});

/** Sensible default villa-readiness template, seeded per org on first use. */
export const DEFAULT_VILLA_TEMPLATE: { name: string; description: string; items: TemplateItemInput[] } = {
  name: "Villa readiness (default)",
  description: "Standard post-clean walkthrough before a guest arrives.",
  items: [
    D("Entrance & exterior", "Entrance, gate and path clean and clear"),
    D("Entrance & exterior", "Outdoor lighting works", "minor"),
    D("Living area", "Floors clean, no stains or odours"),
    D("Living area", "Surfaces dusted, no visible damage to furniture", "major", true),
    D("Living area", "AC cools, remote works and batteries present", "major"),
    D("Living area", "Wi-Fi working, router password card in place", "minor"),
    D("Bedrooms", "Bed made with fresh linen, no stains", "critical", true),
    D("Bedrooms", "Wardrobe and drawers empty and clean", "minor"),
    D("Bedrooms", "Bedside lights and AC work", "major"),
    D("Bathrooms", "Toilet, shower and basin clean and disinfected", "critical", true),
    D("Bathrooms", "Hot water runs, no leaks or blocked drains", "critical"),
    D("Bathrooms", "Fresh towels and toiletries stocked", "major"),
    D("Kitchen", "Surfaces, sink and appliances clean", "major", true),
    D("Kitchen", "Fridge clean, empty of previous guest items", "major"),
    D("Kitchen", "Crockery and cutlery complete and clean", "minor"),
    D("Pool & garden", "Pool clear, water clean, no debris", "critical", true),
    D("Pool & garden", "Terrace and loungers wiped, cushions in place", "minor"),
    D("Pool & garden", "Garden tidy, no standing water", "minor"),
    D("Safety", "Door locks and keys/codes work", "critical"),
    D("Safety", "Smoke detector and first-aid kit present", "major"),
  ],
};

export interface ScorableItem {
  severity: ItemSeverity;
  result: ItemResult;
}

export interface InspectionScore {
  total: number;
  pending: number;
  passed: number;
  failed: number;
  na: number;
  /** 0..100 weighted by severity, excluding N/A and pending. null if nothing scored. */
  scorePct: number | null;
  criticalFailed: number;
  result: "passed" | "failed";
}

export function scoreInspection(items: ScorableItem[]): InspectionScore {
  let pass = 0, fail = 0, na = 0, pending = 0, wPass = 0, wFail = 0, critFail = 0;
  for (const it of items) {
    const w = SEVERITY_WEIGHT[it.severity] ?? 1;
    if (it.result === "pass") { pass++; wPass += w; }
    else if (it.result === "fail") { fail++; wFail += w; if (it.severity === "critical") critFail++; }
    else if (it.result === "na") na++;
    else pending++;
  }
  const denom = wPass + wFail;
  const scorePct = denom === 0 ? null : Math.round((wPass / denom) * 100);
  // A critical failure always fails the inspection regardless of score.
  const result = critFail === 0 && scorePct !== null && scorePct >= PASS_THRESHOLD_PCT ? "passed" : "failed";
  return { total: items.length, pending, passed: pass, failed: fail, na, scorePct, criticalFailed: critFail, result };
}

export interface CompletableItem extends ScorableItem {
  photoRequired: boolean;
  hasPhoto: boolean;
  label: string;
}

/** An inspection can be finished once every item is answered and required photos exist. */
export function completionBlockers(items: CompletableItem[]): string[] {
  const out: string[] = [];
  const pending = items.filter((i) => i.result === "pending").length;
  if (pending > 0) out.push(`${pending} item${pending === 1 ? "" : "s"} not answered yet.`);
  for (const i of items) {
    if ((i.result === "pass" || i.result === "fail") && i.photoRequired && !i.hasPhoto) {
      out.push(`Photo required: ${i.label}`);
    }
  }
  return out;
}

/** What happens to the turnover board status when an inspection completes. */
export function turnoverStatusAfterInspection(
  current: string,
  result: "passed" | "failed",
): "done" | "in-progress" | null {
  if (current !== "inspection") return null; // never overrule a board move made by hand
  return result === "passed" ? "done" : "in-progress";
}

export const DEFAULT_INSPECT_BUFFER_MIN = 60;
const MIN_BUFFER = 20;
const MAX_BUFFER = 120;
const MIN_SAMPLES = 5;

/**
 * Minutes to reserve for an inspection before guest arrival: the median
 * of recent real inspection durations (padded 15 min for walking to the villa),
 * clamped 20..120. Falls back to the 60 min default with fewer than 5 samples.
 */
export function inspectBufferMinutes(durationsMin: number[]): number {
  const d = durationsMin.filter((x) => Number.isFinite(x) && x >= 1 && x <= 240).sort((a, b) => a - b);
  if (d.length < MIN_SAMPLES) return DEFAULT_INSPECT_BUFFER_MIN;
  const mid = Math.floor(d.length / 2);
  const median = d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2;
  return Math.min(MAX_BUFFER, Math.max(MIN_BUFFER, Math.round(median + 15)));
}

/** Pass rate (0..100) over completed inspections; null when none. */
export function passRate(results: Array<"passed" | "failed">): number | null {
  if (results.length === 0) return null;
  return Math.round((results.filter((r) => r === "passed").length / results.length) * 100);
}
