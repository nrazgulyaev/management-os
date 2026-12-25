import "server-only";

import { and, desc, eq, isNotNull } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { conversationMessages } from "@/lib/db/schema/messaging";
import { recordAuditEvent } from "@/features/audit/services";
import { googleMapsUrl, readCoordinates } from "@/features/villas/geo";
import { LANGUAGES } from "@/features/inbox/guest-pure";
import { aiReady, translate, type Ask } from "@/features/inbox/translate";
import { appendMessage, ensureActiveSession } from "@/features/guest-ai-concierge/services";
import { isTakenOver } from "@/features/guest-ai-concierge/takeover";
import { getActiveStayTokenForBooking, loadBookingFacts } from "@/features/guest-journey/services";
import { placeholderValues, renderText } from "@/features/guest-journey/rules-pure";
import { RECIPES } from "@/features/guest-journey/schema";
import { queueMessage, whyNotOutgoing } from "@/lib/messaging/outgoing";
import { baliDate } from "@/lib/stay-dates";
import { claimAsk, loadStayTimes, settleAsk } from "./store";
import { languageCode, STAY_TIMES_MODEL, whyNotAsk, type Side } from "./stay-times-pure";

/**
 * The question in the guest's language: the one stored for the guest, otherwise the one
 * they write in here. A translation that changes a number is thrown away, and the text
 * then goes out as it was written.
 */
export async function inGuestLanguage(organizationId: string, threadId: string | null, stored: string | null, text: string, ask?: Ask): Promise<{ text: string; language: string | null }> {
  let to = languageCode(stored, LANGUAGES);
  if (!to && threadId) {
    const [m] = await requireDb()
      .select({ language: conversationMessages.language })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.threadId, threadId),
          eq(conversationMessages.organizationId, organizationId),
          eq(conversationMessages.direction, "inbound"),
          isNotNull(conversationMessages.language),
        ),
      )
      .orderBy(desc(conversationMessages.receivedAt))
      .limit(1);
    to = languageCode(m?.language ?? null, LANGUAGES);
  }
  if (!to || to === "en" || (!ask && !aiReady())) return { text, language: null };
  const done = await translate(text, to, { from: "us", knownSecrets: [], ask });
  return done.ok ? { text: done.text, language: to } : { text, language: null };
}

/** Where a guest can be asked: their conversation, otherwise the concierge chat of their guest page. */
export type Outlet = { ok: true; threadId: string } | { ok: true; threadId: null; tokenId: string } | { ok: false; reason: string };

export async function outletFor(organizationId: string, bookingId: string, threadId: string | null): Promise<Outlet> {
  const blocked = threadId ? await whyNotOutgoing(organizationId, threadId) : "There is no conversation with this guest yet, so there is nowhere to ask.";
  if (threadId && !blocked) return { ok: true, threadId };
  const token = await getActiveStayTokenForBooking(bookingId);
  if (token && token.organizationId === organizationId && token.expiresAt > new Date()) return { ok: true, threadId: null, tokenId: token.id };
  return { ok: false, reason: blocked! };
}

export interface Question {
  organizationId: string;
  bookingId: string;
  side: Side;
  outlet: Extract<Outlet, { ok: true }>;
  language: string | null;
  text: string;
  /** Null = an automation asks. */
  userId: string | null;
  sendAfter?: Date;
}

/** Puts the question once: whoever comes second within a day is told so. */
export async function putQuestion(q: Question, ask?: Ask): Promise<{ ok: true; messageId: string | null } | { ok: false; error: string }> {
  const claim = await claimAsk(q.organizationId, q.bookingId, q.side, q.userId);
  if (!claim) return { ok: false, error: "This guest was asked less than a day ago." };
  let sent = false;
  let messageId: string | null = null;
  try {
    const said = await inGuestLanguage(q.organizationId, q.outlet.threadId, q.language, q.text, ask);
    if (q.outlet.threadId !== null) {
      const queued = await queueMessage({
        organizationId: q.organizationId,
        threadId: q.outlet.threadId,
        text: said.text,
        senderUserId: q.userId,
        origin: q.userId ? null : "automation",
        sendAfter: q.sendAfter,
        language: said.language,
        original: said.language ? { text: q.text, language: "en" } : null,
      });
      if (!queued.ok) return queued;
      messageId = queued.messageId;
    } else {
      const sessionId = await ensureActiveSession({ guestStayTokenId: q.outlet.tokenId, bookingId: q.bookingId });
      if (!sessionId) return { ok: false, error: "The concierge chat could not be opened." };
      if (await isTakenOver(sessionId)) return { ok: false, error: "A colleague is talking to this guest in the concierge chat. Ask there." };
      await appendMessage({ sessionId, role: "assistant", content: said.text, model: STAY_TIMES_MODEL, toolContextJson: { asks: q.side } });
    }
    sent = true;
    return { ok: true, messageId };
  } finally {
    await settleAsk(claim, sent, messageId);
  }
}

const CLOSED = "Only a confirmed booking whose stay is not over can be asked.";

/** One question to one guest, because a person pressed the button. */
export async function askStayTime(
  organizationId: string,
  bookingId: string,
  side: Side,
  userId: string,
  ask?: Ask,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date();
  const b = (await loadBookingFacts(organizationId, now)).find((x) => x.id === bookingId);
  if (!b) return { ok: false, error: "Booking not found." };
  const today = baliDate(now);
  const open = side === "arrival" ? b.status === "confirmed" && b.checkIn >= today : ["confirmed", "checked_in"].includes(b.status) && b.checkOut >= today;
  if (!open) return { ok: false, error: CLOSED };
  const times = (await loadStayTimes(organizationId, [bookingId]))[bookingId];
  const known = whyNotAsk(side, times[side], now);
  if (known) return { ok: false, error: known };
  const outlet = await outletFor(organizationId, bookingId, b.threadId);
  if (!outlet.ok) return { ok: false, error: outlet.reason };
  const recipe = RECIPES.find((r) => r.config.asks === side)!;
  const at = readCoordinates(b.villaCoordinates);
  const values = { ...placeholderValues(b, at ? googleMapsUrl(at) : null), check_in_time: times.checkInFrom, check_out_time: times.checkOutUntil };
  const rendered = renderText(recipe.config.text!, values);
  if (!rendered.ok) return { ok: false, error: rendered.reason };
  const put = await putQuestion({ organizationId, bookingId, side, outlet, language: b.language, text: rendered.text, userId }, ask);
  if (!put.ok) return put;
  await recordAuditEvent({ organizationId, actorUserId: userId, action: "booking.stay_time.ask", entityType: "booking", entityId: bookingId, after: { side, messageId: put.messageId } });
  return { ok: true };
}
