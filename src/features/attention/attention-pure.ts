/**
 * Needs-attention inbox — pure ranking / filtering / snooze logic. No I/O.
 *
 * Items come from org-scoped SQL reads (attention-signals.ts). Each carries a
 * stable `key` (kind + entity id) and a `fingerprint` (the state that makes it
 * an issue). Snooze/dismiss is stored against (key, fingerprint): if the
 * fingerprint later changes the item is considered materially different and
 * re-appears.
 */

export const ATTENTION_KINDS = [
  "statement_disputed",
  "statement_stuck",
  "payout_stuck",
  "booking_unpaid",
  "maintenance_open",
  "damage_open",
  "task_overdue",
  "owner_message",
  "guest_message",
  "review_unanswered",
  "job_failed",
  "commitment_due",
  "turnover_at_risk",
  "channel_alert",
  "payment_needs_person",
  "booking_request",
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export const KIND_LABEL: Record<AttentionKind, string> = {
  statement_disputed: "Disputed statements",
  statement_stuck: "Statements not progressing",
  payout_stuck: "Payouts stuck",
  booking_unpaid: "Unpaid bookings",
  maintenance_open: "Maintenance",
  damage_open: "Damage reports",
  task_overdue: "Overdue tasks",
  owner_message: "Owner messages",
  guest_message: "Guest messages",
  review_unanswered: "Reviews to answer",
  job_failed: "Failed jobs",
  commitment_due: "Guest promises due",
  turnover_at_risk: "Turnovers at risk",
  channel_alert: "Channel problems",
  payment_needs_person: "Payments to sort out",
  booking_request: "Booking requests",
};

export type Severity = "critical" | "high" | "medium" | "low";
export const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 8,
  high: 4,
  medium: 2,
  low: 1,
};

export interface AttentionItem {
  /** Stable: `${kind}:${entityId}`. */
  key: string;
  kind: AttentionKind;
  entityId: string;
  title: string;
  detail: string;
  href: string;
  severity: Severity;
  /** Days since the issue started (>= 0). */
  ageDays: number;
  /** Money at stake in minor units (2 implied decimals), or null. */
  moneyMinor: number | null;
  currency: string | null;
  /** Villa code and guest, for the sources the manager's desk lists. */
  villa?: string | null;
  guest?: string | null;
  /** State snapshot; changes when the issue materially changes. */
  fingerprint: string;
}

export function itemKey(kind: AttentionKind, entityId: string): string {
  return `${kind}:${entityId}`;
}

/** Rough USD equivalent for RANKING ONLY (never displayed). */
const APPROX_PER_USD: Record<string, number> = { IDR: 16_000, EUR: 0.92, AUD: 1.5, GBP: 0.8 };
export function approxUsd(minor: number | null, currency: string | null): number {
  if (minor === null || !Number.isFinite(minor) || minor <= 0) return 0;
  const major = minor / 100;
  const per = APPROX_PER_USD[(currency ?? "USD").toUpperCase()] ?? 1;
  return major / per;
}

/**
 * score = severityWeight × ageFactor × moneyFactor
 *   ageFactor   = 1 + min(age, 60) / 10        (1 .. 7)
 *   moneyFactor = 1 + log10(1 + usd) / 2       (1 for no money, ~3.5 at $100k)
 */
export function scoreItem(item: Pick<AttentionItem, "severity" | "ageDays" | "moneyMinor" | "currency">): number {
  const age = Math.max(0, Math.min(item.ageDays, 60));
  const ageFactor = 1 + age / 10;
  const moneyFactor = 1 + Math.log10(1 + approxUsd(item.moneyMinor, item.currency)) / 2;
  return SEVERITY_WEIGHT[item.severity] * ageFactor * moneyFactor;
}

export function rankItems<T extends AttentionItem>(items: T[]): (T & { score: number })[] {
  return items
    .map((i) => ({ ...i, score: scoreItem(i) }))
    .sort((a, b) => b.score - a.score || b.ageDays - a.ageDays || a.key.localeCompare(b.key));
}

export interface ItemState {
  itemKey: string;
  fingerprint: string;
  action: "snoozed" | "dismissed";
  snoozedUntil: Date | null;
}

/** True when the stored state still hides the item. */
export function isHiddenByState(state: ItemState | undefined, item: AttentionItem, now: Date): boolean {
  if (!state) return false;
  if (state.fingerprint !== item.fingerprint) return false; // materially changed
  if (state.action === "dismissed") return true;
  return state.snoozedUntil !== null && state.snoozedUntil.getTime() > now.getTime();
}

export function applyStates<T extends AttentionItem>(
  items: T[],
  states: ItemState[],
  now: Date,
): { visible: T[]; hidden: T[] } {
  const byKey = new Map(states.map((s) => [s.itemKey, s]));
  const visible: T[] = [];
  const hidden: T[] = [];
  for (const i of items) (isHiddenByState(byKey.get(i.key), i, now) ? hidden : visible).push(i);
  return { visible, hidden };
}

export function countByKind(items: Pick<AttentionItem, "kind">[]): Partial<Record<AttentionKind, number>> {
  const out: Partial<Record<AttentionKind, number>> = {};
  for (const i of items) out[i.kind] = (out[i.kind] ?? 0) + 1;
  return out;
}

export function filterByKind<T extends Pick<AttentionItem, "kind">>(items: T[], kind: AttentionKind | null): T[] {
  return kind ? items.filter((i) => i.kind === kind) : items;
}

export function daysBetween(from: Date | string | null, now: Date): number {
  if (!from) return 0;
  const t = from instanceof Date ? from.getTime() : Date.parse(from);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}

/** Snooze presets → absolute end time. Returns null for an unknown preset. */
export function snoozeUntil(preset: "1d" | "3d" | "7d" | "14d", now: Date): Date | null {
  const days = { "1d": 1, "3d": 3, "7d": 7, "14d": 14 }[preset];
  if (!days) return null;
  return new Date(now.getTime() + days * 86_400_000);
}
