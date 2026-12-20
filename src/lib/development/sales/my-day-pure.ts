/**
 * Sales "My day" + post-call debrief — pure logic (no DB, no network).
 *
 * My day merges seven kinds of real follow-up items into one list ranked by
 * urgency. The debrief turns one post-call form into a CRM activity, an
 * optional follow-up task and an optional lead status change.
 */

export const MY_DAY_KINDS = [
  "lead_waiting",
  "replied",
  "task",
  "offer_viewed",
  "deal_deadline",
  "hold_expiring",
] as const;
export type MyDayKind = (typeof MY_DAY_KINDS)[number];

export const MY_DAY_KIND_LABEL: Record<MyDayKind, string> = {
  lead_waiting: "New leads waiting for a reply",
  replied: "Buyers who replied",
  task: "Tasks and callbacks",
  offer_viewed: "Offers the buyer opened",
  deal_deadline: "Deal deadlines",
  hold_expiring: "Unit holds",
};

export interface MyDayItem {
  /** Stable key, unique across kinds. */
  key: string;
  kind: MyDayKind;
  title: string;
  detail: string;
  href: string | null;
  /** Higher = more urgent. Only for ordering. */
  urgency: number;
  /** True when the item is already late / over its limit. */
  late: boolean;
  /** Lead role id when a call debrief makes sense for this item. */
  leadRoleId: string | null;
  /** Current status of that lead (for the debrief's status options). */
  leadStatus: string | null;
  /** Lead's name, for the debrief header. */
  leadName: string | null;
  /** Open task id when the item can be ticked off. */
  taskId: string | null;
  /** Shown when the item is not assigned to anyone. */
  unassigned: boolean;
}

export const compareItems = (a: MyDayItem, b: MyDayItem): number =>
  b.urgency - a.urgency || a.key.localeCompare(b.key);

export function rankItems(items: readonly MyDayItem[]): MyDayItem[] {
  return [...items].sort(compareItems);
}

export function countByKind(items: readonly MyDayItem[]): Record<MyDayKind, number> {
  const out = Object.fromEntries(MY_DAY_KINDS.map((k) => [k, 0])) as Record<MyDayKind, number>;
  for (const i of items) out[i.kind] += 1;
  return out;
}

// ---------------------------------------------------------------------------
// Urgency scores (documented so the ranking is explainable)
// ---------------------------------------------------------------------------
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Lead waiting for a first reply: over the SLA outranks nearly everything. */
export function leadWaitingUrgency(waitedMinutes: number, targetMinutes: number): number {
  const target = Math.max(1, targetMinutes);
  return waitedMinutes >= target
    ? 1000 + Math.min(waitedMinutes, 60 * 24 * 7) / 60
    : 600 + (waitedMinutes / target) * 100;
}

/** Buyer replied to a follow-up: hot, but cools with age. */
export function repliedUrgency(hoursSince: number): number {
  return 800 - clamp(hoursSince, 0, 168) / 2;
}

/** Task: overdue grows with days late; due today is a flat mid score; priority nudges. */
export function taskUrgency(dueDay: string, today: string, priority: string): number {
  const nudge = priority === "high" ? 30 : priority === "low" ? -20 : 0;
  const diff = dayDiff(dueDay, today); // >0 = overdue
  if (diff > 0) return 700 + clamp(diff, 1, 60) + nudge;
  return 500 + nudge;
}

/** Offer opened by the buyer: freshest view first. */
export function offerViewedUrgency(hoursSinceView: number): number {
  return 560 - clamp(hoursSinceView, 0, 72) / 4;
}

/** Deal deadline: overdue is top; otherwise nearer is higher. */
export function dealDeadlineUrgency(bizDaysLeft: number, overdue: boolean): number {
  return overdue ? 900 : 450 - clamp(bizDaysLeft, 0, 30) * 15;
}

/** Hold: expired (not yet released) then closest to expiry. */
export function holdUrgency(hoursLeft: number): number {
  return hoursLeft <= 0 ? 650 : 480 - clamp(hoursLeft, 0, 48) / 2;
}

/** Whole days from `a` to `b` (YYYY-MM-DD), b - a. */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function ageLabel(hours: number): string {
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.floor(hours)} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function leftLabel(hours: number): string {
  if (hours <= 0) return "expired";
  if (hours < 24) return `${Math.max(1, Math.floor(hours))} h left`;
  return `${Math.floor(hours / 24)} d left`;
}

// ---------------------------------------------------------------------------
// Debrief
// ---------------------------------------------------------------------------
export const DEBRIEF_OUTCOMES = ["reached", "no_answer", "voicemail", "wrong_number", "not_interested"] as const;
export type DebriefOutcome = (typeof DEBRIEF_OUTCOMES)[number];

export const DEBRIEF_OUTCOME_LABEL: Record<DebriefOutcome, string> = {
  reached: "Reached the buyer",
  no_answer: "No answer",
  voicemail: "Left a voicemail",
  wrong_number: "Wrong number",
  not_interested: "Not interested",
};

export const isDebriefOutcome = (v: string): v is DebriefOutcome =>
  (DEBRIEF_OUTCOMES as readonly string[]).includes(v);

/** Headline for the call activity. */
export function debriefTitle(outcome: DebriefOutcome): string {
  return `Call: ${DEBRIEF_OUTCOME_LABEL[outcome].toLowerCase()}`;
}

/** Activity body: notes + next step, trimmed; null when both are empty. */
export function debriefBody(notes: string, nextStep: string): string | null {
  const parts: string[] = [];
  if (notes.trim()) parts.push(notes.trim());
  if (nextStep.trim()) parts.push(`Next step: ${nextStep.trim()}`);
  return parts.length ? parts.join("\n\n") : null;
}

/** Sensible default follow-up for the outcome (days from today); null = none suggested. */
export function suggestedFollowUpDays(outcome: DebriefOutcome): number | null {
  switch (outcome) {
    case "no_answer": return 1;
    case "voicemail": return 2;
    case "reached": return 3;
    default: return null;
  }
}

/** Suggested lead status for the outcome; null = leave as is. */
export function suggestedStatus(outcome: DebriefOutcome): "lost" | "contacted" | null {
  if (outcome === "not_interested") return "lost";
  if (outcome === "reached") return "contacted";
  return null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDay(v: string): boolean {
  return DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
    new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
}

/** Task due moment: 09:00 WITA (= 01:00 UTC) of the chosen Bali day. */
export function dueAtForDay(day: string): Date {
  return new Date(`${day}T01:00:00Z`);
}

/** Total open items across all kinds. */
export function digestTotal(counts: Readonly<Record<MyDayKind, number>>): number {
  return MY_DAY_KINDS.reduce((s, k) => s + (counts[k] ?? 0), 0);
}

/** One-line summary of the non-zero kinds, e.g. "2 new leads waiting for a reply, 1 task". */
export function digestBody(counts: Readonly<Record<MyDayKind, number>>): string {
  return MY_DAY_KINDS.filter((k) => (counts[k] ?? 0) > 0)
    .map((k) => `${counts[k]} ${MY_DAY_KIND_LABEL[k].toLowerCase()}`)
    .join(" · ");
}

export function digestTitle(total: number): string {
  return `Your sales day: ${total} open item${total === 1 ? "" : "s"}`;
}
