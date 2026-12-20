/**
 * Lead nurture + speed-to-lead — pure logic (no DB, no network).
 *
 * Sequences send WhatsApp / email steps to a lead with delays, only inside a
 * daytime window in Bali, and stop on reply, opt-out or when the lead
 * closes. Speed-to-lead measures the time from lead creation to the first
 * human touch, optionally counted in working minutes only.
 */
import { isBusinessDay } from "./deal-room-pure";

export const NURTURE_CHANNELS = ["whatsapp", "email"] as const;
export type NurtureChannel = (typeof NURTURE_CHANNELS)[number];

export const STOP_REASON_LABEL: Record<string, string> = {
  replied: "Lead replied",
  opted_out: "Unsubscribed",
  lead_closed: "Lead reserved, signed or lost",
  manual: "Stopped by a user",
  sequence_paused: "Sequence switched off",
};

export const SEND_STATUS_LABEL: Record<string, string> = {
  sending: "Sending",
  sent: "Sent",
  dry_run: "Not sent (channel in test mode)",
  skipped: "Not sent",
  failed: "Failed",
};

export const SKIP_REASON_LABEL: Record<string, string> = {
  no_whatsapp_number: "No WhatsApp number on the contact",
  no_email: "No email on the contact",
  whatsapp_not_connected: "WhatsApp is not connected for this company",
  needs_template: "Outside WhatsApp's 24-hour window and the step has no approved template",
  dry_run: "Channel is in test mode — nothing was delivered",
  resend_not_configured: "Email sending is not configured",
};

/** Lead statuses at which every sequence stops. */
export const CLOSING_LEAD_STATUSES = ["reservation", "contract_pending", "contract_signed", "lost"] as const;

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
export const PLACEHOLDERS = ["first_name", "full_name", "project", "company"] as const;
export type PlaceholderValues = Partial<Record<(typeof PLACEHOLDERS)[number], string | null>>;

export function firstNameOf(fullName: string | null | undefined): string {
  const t = (fullName ?? "").trim().split(/\s+/)[0];
  return t || "there";
}

/** Replace {{first_name}} etc. Unknown placeholders are left as-is so typos show in preview. */
export function renderTemplate(body: string, values: PlaceholderValues): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key: string) => {
    if (!(PLACEHOLDERS as readonly string[]).includes(key)) return m;
    const v = values[key as keyof PlaceholderValues];
    if (key === "first_name") return v ? String(v) : "there";
    return v ? String(v) : "";
  });
}

export function unknownPlaceholders(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)) {
    if (!(PLACEHOLDERS as readonly string[]).includes(m[1])) out.add(m[1]);
  }
  return [...out];
}

// ---------------------------------------------------------------------------
// WhatsApp STOP keywords
// ---------------------------------------------------------------------------
const STOP_WORDS = new Set([
  "stop", "stop all", "unsubscribe", "opt out", "optout",
  "berhenti", "stop kirim", "jangan kirim",
  "стоп", "отписаться", "отписка",
  "退订",
]);

/** True when an inbound message is (only) an opt-out keyword. */
export function isStopMessage(body: string | null | undefined): boolean {
  if (!body) return false;
  const t = body.trim().toLowerCase().replace(/[.!¡?。！\s]+$/u, "").replace(/\s+/g, " ");
  return STOP_WORDS.has(t);
}

/** Digits only, for comparing phone numbers stored in different formats. */
export function phoneDigits(p: string | null | undefined): string | null {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 7 ? d : null;
}

// ---------------------------------------------------------------------------
// Send window (Bali time)
// ---------------------------------------------------------------------------
const WITA_MS = 8 * 3_600_000;
export const SEND_WINDOW = { startHour: 9, endHour: 19 } as const;

/**
 * Earliest moment >= `at` inside the daily send window (09:00–19:00 WITA).
 * Nurture messages never go out at night.
 */
export function nextSendWindow(at: Date): Date {
  const local = new Date(at.getTime() + WITA_MS);
  const h = local.getUTCHours();
  if (h >= SEND_WINDOW.startHour && h < SEND_WINDOW.endHour) return at;
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const startToday = day + SEND_WINDOW.startHour * 3_600_000;
  const target = h < SEND_WINDOW.startHour ? startToday : startToday + 86_400_000;
  return new Date(target - WITA_MS);
}

/** When the next step is due: previous anchor + delay, moved into the send window. */
export function scheduleStep(anchor: Date, delayHours: number): Date {
  return nextSendWindow(new Date(anchor.getTime() + Math.max(0, delayHours) * 3_600_000));
}

/** Whether a free-form WhatsApp message is allowed (customer wrote within 24h). */
export function insideWhatsAppWindow(lastInboundAt: Date | null, now: Date): boolean {
  return !!lastInboundAt && now.getTime() - lastInboundAt.getTime() < 24 * 3_600_000;
}

// ---------------------------------------------------------------------------
// Speed to lead
// ---------------------------------------------------------------------------
export interface SlaSettings {
  targetMinutes: number;
  workingHoursOnly: boolean;
  workStartMinute: number;
  workEndMinute: number;
  alertsEnabled: boolean;
}

export const DEFAULT_SLA: SlaSettings = {
  targetMinutes: 30,
  workingHoursOnly: true,
  workStartMinute: 9 * 60,
  workEndMinute: 18 * 60,
  alertsEnabled: true,
};

/**
 * Minutes between two instants that count toward the SLA. With
 * workingHoursOnly, only time inside [workStart, workEnd) WITA on Indonesian
 * business days (and not on the org's closed days) is counted.
 */
export function slaMinutesBetween(
  start: Date,
  end: Date,
  s: SlaSettings,
  closed: ReadonlySet<string> = new Set(),
): number {
  const a = start.getTime();
  const b = end.getTime();
  if (b <= a) return 0;
  if (!s.workingHoursOnly) return Math.floor((b - a) / 60_000);
  let total = 0;
  const firstLocalDay = Math.floor((a + WITA_MS) / 86_400_000);
  const lastLocalDay = Math.floor((b + WITA_MS) / 86_400_000);
  for (let d = firstLocalDay; d <= lastLocalDay; d++) {
    const iso = new Date(d * 86_400_000).toISOString().slice(0, 10);
    if (!isBusinessDay(iso, closed)) continue;
    const ws = d * 86_400_000 - WITA_MS + s.workStartMinute * 60_000;
    const we = d * 86_400_000 - WITA_MS + s.workEndMinute * 60_000;
    const lo = Math.max(a, ws);
    const hi = Math.min(b, we);
    if (hi > lo) total += hi - lo;
  }
  return Math.floor(total / 60_000);
}

export function describeMinutes(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d} d ${hh} h` : `${d} d`;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
