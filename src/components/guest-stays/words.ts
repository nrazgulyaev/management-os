import type { Tone } from "@/components/dashboard/work-page";
import type { GuestStayTokenRow } from "@/features/guest-stays/services";
import type { SecurityEventRow } from "@/features/guest-stays/security";
import { stayDay, stayMoment } from "@/lib/stay-dates";

/** What the guest did with the link so far. */
export function linkState(t: GuestStayTokenRow): { label: string; tone: Tone } {
  if (t.status === "revoked") return { label: "Cancelled", tone: "danger" };
  if (!t.works) return { label: "Ended", tone: "quiet" };
  return t.accessCount > 0 ? { label: "Guest uses it", tone: "ok" } : { label: "Not opened yet", tone: "warn" };
}

export function opened(t: GuestStayTokenRow): string {
  if (t.accessCount === 0) return t.works ? "The guest has not opened it" : "Never opened";
  const times = t.accessCount === 1 ? "Opened once" : `Opened ${t.accessCount.toLocaleString("en-US")} times`;
  return t.lastAccessedAt ? `${times}, last on ${stayMoment(t.lastAccessedAt)}` : times;
}

export const guestOf = (r: { guestName: string | null; bookingCode?: string | null }) => r.guestName ?? r.bookingCode ?? "Guest without a name";

export const stayOf = (t: GuestStayTokenRow) => [t.villaCode, t.checkIn && t.checkOut && `${stayDay(t.checkIn)} to ${stayDay(t.checkOut)}`].filter(Boolean).join(", ");

export const CODE_STATE: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Waits for the guest", tone: "warn" },
  verified: { label: "Entered", tone: "ok" },
  expired: { label: "Ran out", tone: "quiet" },
  failed: { label: "Wrong too many times", tone: "danger" },
  cancelled: { label: "Replaced", tone: "quiet" },
};

export const CODE_WAY: Record<string, string> = { email: "By email", sms: "By SMS", whatsapp: "By WhatsApp", manual: "Told in person" };

export const WEIGHT: Record<string, { label: string; tone: Tone }> = {
  low: { label: "Normal", tone: "quiet" },
  medium: { label: "Worth knowing", tone: "warn" },
  high: { label: "Look at it", tone: "danger" },
  critical: { label: "Urgent", tone: "danger" },
};

const HAPPENED: Record<string, string> = {
  verification_sent: "Got a code",
  verification_resent: "Asked for the code again",
  verification_failed: "Entered a wrong code",
  verification_verified: "Entered the right code",
  verification_expired: "The code ran out",
  token_rate_limited: "Too many tries, stopped for a while",
  suspicious_access: "Something unusual",
  lock_code_viewed: "Looked at the door code",
  wifi_viewed: "Looked at the Wi-Fi password",
  wifi_password_rotated: "Wi-Fi password was changed",
  wifi_password_migrated: "Wi-Fi password was encrypted",
};

const WHY: Record<string, string> = {
  urgent_spam: "Many urgent messages in a row",
  emergency_concern: "The guest wrote about an emergency",
  redacted: "Private data was hidden in a message",
};
const FROM: Record<string, string> = {
  guest_ai: "A question in the chat was not safe to answer",
  guest_ai_handoff: "A message in the chat",
  guest_ai_handoff_reply: "A message in the chat",
  guest_ai_handoff_attachment: "A file in the chat was refused",
};
const TRIED: Record<string, string> = { token_access: "The page was opened very often", verification: "The code was typed very often" };

export const happened = (type: string) => HAPPENED[type] ?? "Something else";

export function details(e: SecurityEventRow): string | null {
  const m = (e.metadata ?? {}) as Record<string, unknown>;
  const read = (key: string) => (typeof m[key] === "string" ? (m[key] as string) : "");
  return WHY[read("reason")] ?? FROM[read("source")] ?? TRIED[read("kind")] ?? (CODE_WAY[read("channel")] ? [CODE_WAY[read("channel")], read("recipientMasked")].filter(Boolean).join(", ") : null);
}
