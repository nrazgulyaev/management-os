import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { guestReviews } from "@/lib/db/schema/owner-intelligence";
import { isPlatformChannel } from "@/lib/db/schema/messaging";
import { enqueueReviewReply, whyNotSendable } from "@/lib/channel-manager/delivery/messages";
import { callGuestConcierge } from "@/features/guest-ai-concierge/provider";
import { reviewOwnedByOrg } from "./review-scope";
import { checkReviewDraft, REVIEW_SYSTEM } from "./review-reply-pure";
import { REPLY_MAX } from "./review-reply-limits";
import { draftPrompt, type DraftFact } from "@/features/guest-replies/draft-pure";

export async function findReview(organizationId: string, reviewId: string) {
  const [r] = await requireDb().select().from(guestReviews).where(and(eq(guestReviews.id, reviewId), reviewOwnedByOrg(organizationId))).limit(1);
  return r ?? null;
}

export interface ReplyTarget {
  source: string;
  villaId: string | null;
  salesTypeId: string | null;
  transportAccountId: string | null;
  externalReviewId: string | null;
  platformHidden: boolean;
}

/** Null = an answer can be published from here. */
export async function replyBlock(organizationId: string, r: ReplyTarget): Promise<string | null> {
  if (!r.transportAccountId || !r.externalReviewId || !isPlatformChannel(r.source)) return "This review did not come from a connected platform, so answer it where it was left.";
  if (r.platformHidden) return "Hidden by the platform until you review the guest. Review the guest on the platform first.";
  const blocked = await whyNotSendable(organizationId, r);
  if (blocked) return blocked;
  const [link] = rowsOf<{ account_id: string }>(
    await requireDb().execute(sql`select account_id from channel_villa_links where unit_id = ${r.salesTypeId ?? r.villaId} and organization_id = ${organizationId}`),
  );
  return link?.account_id === r.transportAccountId ? null : "The villa was reconnected since this review arrived. Answer on the platform.";
}

type Ask = typeof callGuestConcierge;

/** A draft for a person. Never publishes anything. */
export async function draftReviewReply(
  organizationId: string,
  reviewId: string,
  ask: Ask = callGuestConcierge,
): Promise<{ ok: true; draft: string; removed: number } | { ok: false; error: string }> {
  const review = await findReview(organizationId, reviewId);
  if (!review) return { ok: false, error: "This review was not found." };
  const [villa] = rowsOf<{ name: string | null; unit_code: string }>(
    await requireDb().execute(sql`
      select v.name, v.unit_code from villas v join projects p on p.id = v.project_id
       where v.id = ${review.villaId} and p.organization_id = ${organizationId}`),
  );
  const text = (review.text ?? "").slice(0, 3000);
  const facts: DraftFact[] = [
    { id: "F1", label: "The guest's review", text },
    ...(villa ? [{ id: "F2", label: "Villa", text: villa.name ?? villa.unit_code }] : []),
  ];
  const rating = review.rating === null ? null : Number(review.rating);
  // The review goes in once, as quoted data; only our own facts stand outside it.
  const answer = await ask(REVIEW_SYSTEM, `RATING ${rating ?? "not given"} of 5\n${draftPrompt(facts.slice(1), [{ from: "guest", text }])}`);
  if (!answer.ok || !answer.text) return { ok: false, error: "The AI helper is not available right now. Write the reply yourself." };
  const checked = checkReviewDraft(answer.text, facts, review.reviewerDisplayName, rating);
  return { ok: true, draft: checked.text.slice(0, REPLY_MAX), removed: checked.removed };
}

/**
 * Put a person's answer on its way, once. The claim on the review row decides between
 * two clicks or two people; a failed attempt's outbox row is reused, never doubled.
 */
export async function sendReviewReply(organizationId: string, reviewId: string, text: string, userId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const reply = text.trim();
  if (!reply) return { ok: false, error: "Write the reply first." };
  if (reply.length > REPLY_MAX) return { ok: false, error: `Keep the reply under ${REPLY_MAX} characters.` };
  const review = await findReview(organizationId, reviewId);
  if (!review) return { ok: false, error: "This review was not found." };
  const blocked = await replyBlock(organizationId, review);
  if (blocked) return { ok: false, error: blocked };
  const done = await requireDb().transaction(async (tx) => {
    const claimed = await tx
      .update(guestReviews)
      .set({ replyDraft: reply, replyStatus: "sending", replyError: null, repliedBy: userId, updatedAt: new Date() })
      .where(
        and(
          eq(guestReviews.id, reviewId),
          reviewOwnedByOrg(organizationId),
          sql`${guestReviews.replyStatus} in ('none', 'failed')`,
          isNull(guestReviews.responseText),
        ),
      )
      .returning({ id: guestReviews.id });
    if (claimed.length === 0) return false;
    const again = rowsOf(
      await tx.execute(sql`
        update channel_outbox set status = 'pending', villa_id = ${review.salesTypeId ? null : review.villaId}, sales_type_id = ${review.salesTypeId}, next_attempt_at = now(), finished_at = null, lease_until = null, attempts = 0, last_error = null
         where id = (select id from channel_outbox where review_id = ${reviewId} and organization_id = ${organizationId} and status in ('needs_person', 'pending') order by version desc limit 1)
        returning id`),
    );
    if (again.length === 0) await enqueueReviewReply(tx, reviewId);
    return true;
  });
  return done ? { ok: true } : { ok: false, error: "A reply to this review was already sent or is on its way." };
}
