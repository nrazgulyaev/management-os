/** Pure logic for the management unified inbox: merge, sort, SLA, effective status, filters. */

export type InboxKind = "thread" | "concierge" | "direct" | "owner";
export const INBOX_KINDS: readonly InboxKind[] = ["thread", "concierge", "direct", "owner"];
export type InboxStatus = "open" | "snoozed" | "closed";

export interface InboxState {
  status: InboxStatus;
  snoozedUntil: Date | null;
  assignedToUserId: string | null;
  lastReadAt: Date | null;
  statusChangedAt: Date | null;
}

/** One conversation as read from a source store, before state is applied. */
export interface RawConversation {
  kind: InboxKind;
  id: string;
  /** whatsapp | sms | email | telegram | instagram | facebook_messenger | concierge | direct_booking | owner */
  channel: string;
  title: string;
  personName: string | null;
  bookingId: string | null;
  bookingCode: string | null;
  villaId: string | null;
  villaName: string | null;
  lastMessageAt: Date | null;
  lastMessagePreview: string | null;
  lastMessageFrom: "guest" | "staff" | "ai" | "owner" | "system" | null;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  /** Source-native unread signal, used only until someone opens the conversation in this inbox. */
  nativeUnread: boolean | null;
  /** Source-native "needs a human" flag (e.g. open AI handoff). */
  needsHuman?: boolean;
}

export interface InboxItem extends RawConversation {
  key: string;
  status: InboxStatus;
  rawStatus: InboxStatus;
  snoozedUntil: Date | null;
  assignedToUserId: string | null;
  assignedToName: string | null;
  unread: boolean;
  awaitingReply: boolean;
  /** Milliseconds since the last inbound message while it is unanswered; null otherwise. */
  slaAgeMs: number | null;
}

export const convKey = (kind: InboxKind, id: string) => `${kind}:${id}`;

const t = (d: Date | null | undefined) => (d ? d.getTime() : null);

/** Awaiting reply = the guest/owner wrote last and no staff reply followed (or a human was requested). */
export function isAwaitingReply(c: Pick<RawConversation, "lastInboundAt" | "lastOutboundAt" | "needsHuman">): boolean {
  const inb = t(c.lastInboundAt);
  if (inb === null) return false;
  const out = t(c.lastOutboundAt);
  if (out === null || inb > out) return true;
  return Boolean(c.needsHuman);
}

export function slaAgeMs(c: Pick<RawConversation, "lastInboundAt" | "lastOutboundAt" | "needsHuman">, now: Date): number | null {
  if (!isAwaitingReply(c)) return null;
  return Math.max(0, now.getTime() - (t(c.lastInboundAt) as number));
}

export type SlaTone = "ok" | "warn" | "danger" | "none";
/** <1h ok, <4h warn, otherwise danger. */
export function slaTone(ms: number | null): SlaTone {
  if (ms === null) return "none";
  if (ms < 3_600_000) return "ok";
  if (ms < 4 * 3_600_000) return "warn";
  return "danger";
}

export function formatAge(ms: number | null): string {
  if (ms === null) return "";
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/**
 * Closed conversations re-open when the other side writes again; snoozed ones when the snooze
 * has expired or the other side writes again.
 */
export function effectiveStatus(
  state: Pick<InboxState, "status" | "snoozedUntil" | "statusChangedAt"> | null,
  lastInboundAt: Date | null,
  now: Date,
): InboxStatus {
  if (!state || state.status === "open") return "open";
  const changed = t(state.statusChangedAt);
  const inb = t(lastInboundAt);
  const newInbound = inb !== null && (changed === null || inb > changed);
  if (newInbound) return "open";
  if (state.status === "snoozed") {
    const until = t(state.snoozedUntil);
    if (until !== null && until <= now.getTime()) return "open";
  }
  return state.status;
}

export function isUnread(opts: { lastInboundAt: Date | null; lastReadAt: Date | null; nativeUnread: boolean | null }): boolean {
  const inb = t(opts.lastInboundAt);
  if (inb === null) return false;
  const read = t(opts.lastReadAt);
  if (read !== null) return inb > read;
  return opts.nativeUnread ?? true;
}

export function applyState(
  raw: RawConversation,
  state: InboxState | null,
  assigneeName: string | null,
  now: Date,
): InboxItem {
  const status = effectiveStatus(state, raw.lastInboundAt, now);
  return {
    ...raw,
    key: convKey(raw.kind, raw.id),
    status,
    rawStatus: state?.status ?? "open",
    snoozedUntil: state?.snoozedUntil ?? null,
    assignedToUserId: state?.assignedToUserId ?? null,
    assignedToName: assigneeName,
    unread: isUnread({ lastInboundAt: raw.lastInboundAt, lastReadAt: state?.lastReadAt ?? null, nativeUnread: raw.nativeUnread }),
    awaitingReply: isAwaitingReply(raw),
    slaAgeMs: slaAgeMs(raw, now),
  };
}

/** Awaiting-reply first (oldest inbound = most urgent), then everything else by recency. */
export function sortInbox(items: InboxItem[]): InboxItem[] {
  return [...items].sort((a, b) => {
    if (a.awaitingReply !== b.awaitingReply) return a.awaitingReply ? -1 : 1;
    if (a.awaitingReply && b.awaitingReply) {
      return (t(a.lastInboundAt) ?? 0) - (t(b.lastInboundAt) ?? 0);
    }
    return (t(b.lastMessageAt) ?? 0) - (t(a.lastMessageAt) ?? 0);
  });
}

export interface InboxFilters {
  channel?: string | null;
  assignee?: "me" | "unassigned" | null;
  unread?: boolean;
  villaId?: string | null;
  /** default: open */
  status?: InboxStatus | "all" | null;
}

export function filterInbox(items: InboxItem[], f: InboxFilters, viewerId: string | null): InboxItem[] {
  const status = f.status ?? "open";
  return items.filter((i) => {
    if (status !== "all" && i.status !== status) return false;
    if (f.channel && i.channel !== f.channel) return false;
    if (f.assignee === "me" && (!viewerId || i.assignedToUserId !== viewerId)) return false;
    if (f.assignee === "unassigned" && i.assignedToUserId) return false;
    if (f.unread && !i.unread) return false;
    if (f.villaId && i.villaId !== f.villaId) return false;
    return true;
  });
}

export interface TimelineEntry {
  id: string;
  at: Date;
  from: "guest" | "staff" | "ai" | "owner" | "system" | "note";
  authorName: string | null;
  text: string;
  /** delivery state when the source tracks it (sent / failed / pending ...). */
  deliveryStatus?: string | null;
  channel?: string | null;
  /** Kept by messaging threads only. */
  guest?: {
    contentType: string;
    origin: string | null;
    error: string | null;
    /** ISO time of a message waiting to leave. */
    sendAfter: string | null;
    translatedText: string | null;
    translatedLanguage: string | null;
    language: string | null;
  };
}

/** Merge message + note streams into one chronological timeline. */
export function mergeTimeline(...streams: TimelineEntry[][]): TimelineEntry[] {
  return streams.flat().sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

export function countByChannel(items: InboxItem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) out[i.channel] = (out[i.channel] ?? 0) + 1;
  return out;
}

/** Snooze presets resolved to absolute times (WITA is irrelevant: these are relative durations / next-morning UTC+8). */
export function snoozeUntil(preset: "1h" | "4h" | "tomorrow" | "3d", now: Date): Date {
  if (preset === "1h") return new Date(now.getTime() + 3_600_000);
  if (preset === "4h") return new Date(now.getTime() + 4 * 3_600_000);
  if (preset === "3d") return new Date(now.getTime() + 3 * 86_400_000);
  // tomorrow 08:00 Asia/Makassar (UTC+8, no DST) = 00:00 UTC
  const wita = new Date(now.getTime() + 8 * 3_600_000);
  const next = Date.UTC(wita.getUTCFullYear(), wita.getUTCMonth(), wita.getUTCDate() + 1, 0, 0, 0);
  return new Date(next);
}
