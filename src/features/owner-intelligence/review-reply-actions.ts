"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { draftReviewReply, sendReviewReply } from "./review-reply";

const OFF = { ok: false as const, error: "Guest reviews are not switched on for your company." };

export async function draftReviewReplyAction(input: { id: string }): Promise<{ ok: true; draft: string; removed: number } | { ok: false; error: string }> {
  await requirePermission("guest_review.write");
  const id = z.string().uuid().safeParse(input?.id);
  if (!id.success) return { ok: false, error: "This review was not found." };
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).guestInbox) return OFF;
  return draftReviewReply(organizationId, id.data);
}

const sendSchema = z.object({ id: z.string().uuid(), text: z.string(), confirmed: z.literal(true) });

/** Publishing under the company's name is for those who manage reviews. */
export async function sendReviewReplyAction(input: { id: string; text: string; confirmed: boolean }): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requirePermission("guest_review.manage");
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Confirm before the reply is published." };
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).guestInbox) return OFF;
  const userId = ctx.appUser?.id ?? null;
  const res = await sendReviewReply(organizationId, parsed.data.id, parsed.data.text, userId);
  if (!res.ok) return res;
  await recordAuditEvent({ organizationId, actorUserId: userId, action: "guest_review.reply_send", entityType: "guest_review", entityId: parsed.data.id });
  revalidatePath("/dashboard/owner-intelligence/reviews");
  return { ok: true };
}
