"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser, requirePermission } from "@/features/auth/permissions";
import { approveAiDraft, loadDraftKind, rejectAiDraft } from "@/lib/ai/drafts/review";
import { AI_DRAFT_APPROVE_PERMISSION } from "@/lib/ai/drafts/kinds";

export type AiDraftReviewResult = { ok: true; message: string } | { ok: false; error: string };

const idSchema = z.string().uuid();

async function resolve(draftId: string) {
  const id = idSchema.safeParse(draftId);
  if (!id.success) return null;
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const kind = await loadDraftKind(organizationId, id.data);
  if (!kind) return null;
  // Per-kind permission: a user who cannot create this record cannot approve it.
  const ctx = await requirePermission(AI_DRAFT_APPROVE_PERMISSION[kind]);
  return { organizationId, userId: ctx.appUser?.id ?? null, draftId: id.data };
}

export async function approveAiDraftAction(draftId: string): Promise<AiDraftReviewResult> {
  const r = await resolve(draftId);
  if (!r) return { ok: false, error: "Draft not found." };
  const res = await approveAiDraft(r);
  revalidatePath("/dashboard/ai-drafts");
  revalidatePath("/development-os/ai-drafts");
  return res.ok ? { ok: true, message: res.entityId ? "Approved and created." : "Approved." } : res;
}

export async function rejectAiDraftAction(draftId: string): Promise<AiDraftReviewResult> {
  const r = await resolve(draftId);
  if (!r) return { ok: false, error: "Draft not found." };
  const res = await rejectAiDraft(r);
  revalidatePath("/dashboard/ai-drafts");
  revalidatePath("/development-os/ai-drafts");
  return res.ok ? { ok: true, message: "Rejected." } : res;
}
