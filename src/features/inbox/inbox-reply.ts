import "server-only";

import { loadOrgMessagingCredentials } from "@/lib/messaging/org-credentials";
import { sendOutboundMessage } from "@/lib/messaging/service";
import { isPlatformChannel, type MessagingChannel } from "@/lib/db/schema/messaging";
import { queueMessage, whyNotOutgoing } from "@/lib/messaging/outgoing";
import { getWorkTools } from "@/features/workspace/tools";
import type { InboxKind } from "./inbox-pure";
import { threadReplyTarget } from "./inbox-queries";

export interface ReplyInfo {
  canReply: boolean;
  /** Where the reply will land, in plain words. */
  via: string;
  /** Honest limitation shown instead of the reply box when canReply is false (or as a caveat). */
  note: string | null;
}

const SENDABLE: readonly string[] = ["whatsapp", "telegram", "instagram", "facebook_messenger", "email", "sms"];
export const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  instagram: "Instagram",
  facebook_messenger: "Messenger",
  email: "Email",
  sms: "SMS",
  internal_note: "Internal",
  airbnb: "Airbnb",
  booking_com: "Booking.com",
  expedia: "Expedia",
  agoda: "Agoda",
  trip_com: "Trip.com",
  vrbo: "Vrbo",
  hotels_com: "Hotels.com",
  concierge: "Guest app chat",
  direct_booking: "Direct booking",
  owner: "Owner portal",
};

/** Can staff reply to this conversation, and through what? Org-scoped; the caller verified membership. */
export async function replyInfo(org: string, kind: InboxKind, id: string, writable: boolean, platforms = false): Promise<ReplyInfo> {
  if (!writable) {
    return { canReply: false, via: "", note: "Your role cannot reply on this channel." };
  }
  if (kind === "concierge") {
    return { canReply: true, via: "Guest app chat", note: "Appears as a concierge reply in the guest's stay-app chat. Guests are not notified by email or WhatsApp." };
  }
  if (kind === "direct") {
    return { canReply: true, via: "Direct-booking page", note: "Visible to the guest on their booking status page. Guests are not notified by email or WhatsApp." };
  }
  if (kind === "owner") {
    return { canReply: true, via: "Owner portal", note: "Appears in the owner's portal inbox." };
  }
  const target = await threadReplyTarget(org, id);
  if (!target) return { canReply: false, via: "", note: "This conversation has no channel to reply on." };
  const label = CHANNEL_LABEL[target.channel] ?? target.channel;
  if (platforms && isPlatformChannel(target.channel)) {
    const blocked = await whyNotOutgoing(org, id);
    return { canReply: !blocked, via: label, note: blocked };
  }
  if (!SENDABLE.includes(target.channel)) {
    return { canReply: false, via: label, note: `${label} conversations are read-only here.` };
  }
  if (!target.recipient) {
    return { canReply: false, via: label, note: `No ${label} address is stored for this contact, so a reply cannot be sent.` };
  }
  const creds = await loadOrgMessagingCredentials(org, target.channel as MessagingChannel);
  if (!creds) {
    return {
      canReply: false,
      via: label,
      note: `${label} is not connected for this organization, so replies cannot be delivered. Connect it in messaging settings.`,
    };
  }
  return { canReply: true, via: label, note: null };
}

/** Send through the existing unified-messaging path (same service the Dev OS inbox uses). */
export async function sendThreadReply(
  org: string,
  threadId: string,
  text: string,
  senderUserId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const target = await threadReplyTarget(org, threadId);
  if (target && isPlatformChannel(target.channel) && (await getWorkTools(org)).guestInbox) {
    const r = await queueMessage({ organizationId: org, threadId, text, senderUserId });
    return r.ok ? { ok: true } : r;
  }
  if (!target || !SENDABLE.includes(target.channel)) return { ok: false, error: "This conversation cannot be replied to here." };
  if (!target.recipient) return { ok: false, error: "No address stored for this contact." };
  const channel = target.channel as MessagingChannel;
  const credentials = await loadOrgMessagingCredentials(org, channel);
  if (!credentials) return { ok: false, error: "This channel is not connected, so the message was not sent." };
  const res = await sendOutboundMessage({
    organizationId: org,
    threadId,
    channel,
    credentials,
    recipientExternalId: target.recipient,
    text,
    subject: channel === "email" ? `Re: ${target.subject ?? "Your message"}`.slice(0, 200) : undefined,
    senderUserId: senderUserId ?? undefined,
  });
  if (!res.ok) return { ok: false, error: res.error ?? "Sending failed." };
  return { ok: true };
}
