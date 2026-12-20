/** Pure punch-list logic: statuses, transitions, bulk parsing, overdue, CSV, handover gate. */

export const PUNCH_STATUSES = ["open", "in_progress", "ready_for_review", "closed"] as const;
export type PunchStatus = (typeof PUNCH_STATUSES)[number];
export const PUNCH_PRIORITIES = ["low", "medium", "high", "critical"] as const;
export type PunchPriority = (typeof PUNCH_PRIORITIES)[number];
export const PUNCH_TRADES = [
  "civil", "structural", "mep_electrical", "plumbing", "hvac", "carpentry", "painting",
  "tiling", "finishing", "glazing", "pool", "landscaping", "other",
] as const;
export type PunchTrade = (typeof PUNCH_TRADES)[number];

export const STATUS_LABEL: Record<PunchStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  ready_for_review: "Ready for review",
  closed: "Closed",
};

/** open → in_progress → ready_for_review → closed; review may bounce back to open (reject); closed may reopen. */
const NEXT: Record<PunchStatus, PunchStatus[]> = {
  open: ["in_progress", "ready_for_review"],
  in_progress: ["open", "ready_for_review"],
  ready_for_review: ["closed", "open"],
  closed: ["open"],
};

export function canTransition(from: string, to: string): boolean {
  return (NEXT[from as PunchStatus] ?? []).includes(to as PunchStatus);
}

/** Rejection = ready_for_review → open; requires a reason. */
export function isRejection(from: string, to: string): boolean {
  return from === "ready_for_review" && to === "open";
}

export function isOpenStatus(s: string): boolean {
  return s !== "closed";
}

export function isOverdue(dueDate: string | null | undefined, status: string, today: string): boolean {
  return Boolean(dueDate) && isOpenStatus(status) && String(dueDate).slice(0, 10) < today;
}

export interface BulkLine { location: string | null; description: string; trade: PunchTrade | null }

/**
 * Walk-through quick-add: one snag per line.
 *   "Master bath | Cracked tile by shower"            -> location | description
 *   "Master bath | Cracked tile | tiling"             -> optional 3rd column = trade
 *   "Loose door handle"                               -> description only
 * Blank lines skipped; "- " / "* " / numbering prefixes stripped.
 */
export function parseBulkLines(text: string, max = 200): { lines: BulkLine[]; skipped: number } {
  const lines: BulkLine[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "");
    if (!t) continue;
    const parts = t.split("|").map((p) => p.trim());
    let location: string | null = null;
    let description = "";
    let trade: PunchTrade | null = null;
    if (parts.length === 1) description = parts[0];
    else {
      location = parts[0] || null;
      description = parts[1] ?? "";
      const tr = (parts[2] ?? "").toLowerCase().replace(/[\s-]+/g, "_");
      trade = (PUNCH_TRADES as readonly string[]).includes(tr) ? (tr as PunchTrade) : null;
    }
    if (!description) { skipped++; continue; }
    if (lines.length >= max) { skipped++; continue; }
    lines.push({ location, description: description.slice(0, 2000), trade });
  }
  return { lines, skipped };
}

function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export interface GateSummary { open: number; critical: number; readyForReview: number; message: string | null }

/** Handover gate summary from per-status counts of a unit's items. */
export function summarizeGate(items: { status: string; priority: string }[]): GateSummary {
  const open = items.filter((i) => isOpenStatus(i.status));
  const critical = open.filter((i) => i.priority === "critical").length;
  const readyForReview = open.filter((i) => i.status === "ready_for_review").length;
  const n = open.length;
  return {
    open: n,
    critical,
    readyForReview,
    message: n === 0 ? null : `Handover with ${n} open snag${n === 1 ? "" : "s"}${critical ? ` (${critical} critical)` : ""}`,
  };
}

export function genPunchCode(rand: () => number = Math.random): string {
  return `PL-${Math.floor(rand() * 36 ** 5).toString(36).toUpperCase().padStart(5, "0")}`;
}
