import "server-only";

import { and, desc, eq, isNotNull } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { conversationMessages } from "@/lib/db/schema/messaging";
import { recordAuditEvent } from "@/features/audit/services";
import { googleMapsUrl, readCoordinates } from "@/features/villas/geo";
import { LANGUAGES } from "@/features/inbox/guest-pure";
import { aiReady, translate, type Ask } from "@/features/inbox/translate";
import { loadBookingFacts } from "@/features/guest-journey/services";
import { placeholderValues, renderText } from "@/features/guest-journey/rules-pure";
import { RECIPES } from "@/features/guest-journey/schema";
import { queueMessage } from "@/lib/messaging/outgoing";
import { claimAsk, loadStayTimes, settleAsk } from "./store";
import { languageCode, whyNotAsk, type Side } from "./stay-times-pure";

/**
 * The question in the guest's language: the one stored for the guest, otherwise the one
 * they write in here. A translation that changes a number is thrown away, and the text
 * then goes out as it was written.
 */
export async function inGuestLanguage(organizationId: string, threadId: string, stored: string | null, text: string, ask?: Ask): Promise<{ text: string; language: string | null }> {
  let to = languageCode(stored, LANGUAGES);
  if (!to) {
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

const CLOSED = "Only a confirmed booking whose stay is not over can be asked.";

/** One question to one guest, because a person pressed the button. */
export async function askStayTime(
  organizationId: string,
  bookingId: string,
  side: Side,
  userId: string | null,
  ask?: Ask,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date();
  const b = (await loadBookingFacts(organizationId, now)).find((x) => x.id === bookingId);
  if (!b) return { ok: false, error: "Booking not found." };
  const today = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
  const open = side === "arrival" ? b.status === "confirmed" && b.checkIn >= today : ["confirmed", "checked_in"].includes(b.status) && b.checkOut >= today;
  if (!open) return { ok: false, error: CLOSED };
  const times = (await loadStayTimes(organizationId, [bookingId]))[bookingId];
  const known = times && whyNotAsk(side, times[side], now);
  if (known) return { ok: false, error: known };
  if (!b.threadId) return { ok: false, error: "There is no conversation with this guest yet, so there is nowhere to ask." };

  const recipe = RECIPES.find((r) => r.config.asks === side)!;
  const at = readCoordinates(b.villaCoordinates);
  const values = { ...placeholderValues(b, at ? googleMapsUrl(at) : null), check_in_time: times?.checkInFrom ?? null, check_out_time: times?.checkOutUntil ?? null };
  const rendered = renderText(recipe.config.text!, values);
  if (!rendered.ok) return { ok: false, error: rendered.reason };

  const claim = await claimAsk(organizationId, bookingId, side, userId);
  if (!claim) return { ok: false, error: "Somebody has just asked this guest." };
  let messageId: string | null = null;
  try {
    const said = await inGuestLanguage(organizationId, b.threadId, b.language, rendered.text, ask);
    const sent = await queueMessage({
      organizationId,
      threadId: b.threadId,
      text: said.text,
      senderUserId: userId,
      language: said.language,
      original: said.language ? { text: rendered.text, language: "en" } : null,
    });
    if (!sent.ok) return sent;
    messageId = sent.messageId;
  } finally {
    await settleAsk(claim, messageId);
  }
  await recordAuditEvent({ organizationId, actorUserId: userId, action: "booking.stay_time.ask", entityType: "booking", entityId: bookingId, after: { side, messageId } });
  return { ok: true };
}
