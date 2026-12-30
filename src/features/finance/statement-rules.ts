/** Statement settings as the window shows them, and back. "none" is one answer for the two switches the database has. */

export const WAYS = { formula: "A percent of income", ledger: "Only what you record", off: "Nothing" } as const;
export type Way = keyof typeof WAYS;
export const SOURCES = { bookings: "Bookings", ledger: "Only what you record" } as const;
export const FEE_BASES = { gross: "All income", net: "Net income" } as const;

export interface StatementRules {
  source: keyof typeof SOURCES;
  currency: string;
  feeWay: Way;
  feePct: string;
  feeBase: keyof typeof FEE_BASES;
  feeName: string;
  taxWay: Way;
  taxPct: string;
  taxName: string;
  reserveWay: Way;
  reservePct: string;
  reserveName: string;
  costs: boolean;
  platformFees: boolean;
}

export interface SavedSettings {
  includeFees: boolean;
  includeExpenses: boolean;
  includeManagementFee: boolean;
  taxMode: string;
  taxPct: number | string;
  taxLabel: string;
  reserveMode: string;
  reservePct: number | string;
  reserveLabel: string;
  mgmtMode: string;
  mgmtPct: number | string;
  mgmtLabel: string;
  mgmtBase: "gross" | "net";
  revenueSource: string;
  statementCurrency: string;
}

const way = (mode: string): Way => (mode === "off" || mode === "formula" ? mode : "ledger");

export const rulesFrom = (s: SavedSettings): StatementRules => ({
  source: s.revenueSource === "bookings" ? "bookings" : "ledger",
  currency: s.statementCurrency,
  feeWay: s.includeManagementFee ? way(s.mgmtMode) : "off",
  feePct: String(Number(s.mgmtPct)),
  feeBase: s.mgmtBase,
  feeName: s.mgmtLabel,
  taxWay: way(s.taxMode),
  taxPct: String(Number(s.taxPct)),
  taxName: s.taxLabel,
  reserveWay: way(s.reserveMode),
  reservePct: String(Number(s.reservePct)),
  reserveName: s.reserveLabel,
  costs: s.includeExpenses,
  platformFees: s.includeFees,
});

/** The fields the server action reads. */
export const rulesToFields = (r: StatementRules): Record<string, string> => ({
  revenueSource: r.source,
  statementCurrency: r.currency,
  includeManagementFee: r.feeWay === "off" ? "" : "on",
  mgmtMode: r.feeWay,
  mgmtPct: r.feePct || "0",
  mgmtBase: r.feeBase,
  mgmtLabel: r.feeName,
  taxMode: r.taxWay,
  taxPct: r.taxPct || "0",
  taxLabel: r.taxName,
  reserveMode: r.reserveWay,
  reservePct: r.reservePct || "0",
  reserveLabel: r.reserveName,
  includeExpenses: r.costs ? "on" : "",
  includeFees: r.platformFees ? "on" : "",
});

/** One line of the summary: the big figure and what it is taken from. */
export function rulePart(way: Way, pct: string, from: string): { figure: string; words: string } {
  if (way === "off") return { figure: "0%", words: "Not taken" };
  if (way === "ledger") return { figure: "As is", words: "Only what you record in finance" };
  return { figure: `${pct}%`, words: `of ${from}` };
}

/** "Fee 20%, tax 11%, reserve 3%": how one complex or owner differs, in a line. */
export function rulesInBrief(r: StatementRules): string {
  const one = (name: string, w: Way, pct: string) => (w === "formula" ? `${name} ${pct}%` : w === "off" ? `no ${name}` : `${name} as recorded`);
  const text = [one("fee", r.feeWay, r.feePct), one("tax", r.taxWay, r.taxPct), one("reserve", r.reserveWay, r.reservePct)].join(", ");
  return text[0]!.toUpperCase() + text.slice(1);
}
