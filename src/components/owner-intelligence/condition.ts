import type { Tone } from "@/components/dashboard/work-page";
import type { VillaHealthSnapshot } from "@/lib/db/schema/owner-intelligence";

/** How a villa is doing, in the words people see. */
export const CONDITION: Record<string, { tone: Tone; words: string }> = {
  excellent: { tone: "ok", words: "Excellent" },
  good: { tone: "ok", words: "Good" },
  watch: { tone: "warn", words: "Keep an eye on it" },
  attention: { tone: "danger", words: "Needs attention" },
  unknown: { tone: "quiet", words: "Not known yet" },
};

export const conditionOf = (status: string) => CONDITION[status] ?? CONDITION.unknown;
export const scoreOf = (s: VillaHealthSnapshot) => (s.healthScore === null ? null : Math.round(Number(s.healthScore)));
export const monthOf = (s: VillaHealthSnapshot) => String(s.periodStart).slice(0, 7);
export const monthWord = (ym: string, long = false) => new Intl.DateTimeFormat("en-GB", { month: long ? "long" : "short", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));

/** One record per villa and month, the last one made. */
export function byVillaAndMonth(rows: VillaHealthSnapshot[]): Map<string, Map<string, VillaHealthSnapshot>> {
  const out = new Map<string, Map<string, VillaHealthSnapshot>>();
  // Rows come newest first, so the first one seen for a month is the last one made.
  for (const s of rows) {
    const months = out.get(s.villaId) ?? new Map<string, VillaHealthSnapshot>();
    if (!months.has(monthOf(s))) months.set(monthOf(s), s);
    out.set(s.villaId, months);
  }
  return out;
}

export function newest(months: Map<string, VillaHealthSnapshot>): VillaHealthSnapshot {
  return [...months].sort(([a], [b]) => b.localeCompare(a))[0]![1];
}
