"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { setPhotosShared } from "./owner-photos";

const schema = z.object({ taskId: z.string().uuid(), attachmentIds: z.array(z.string().uuid()).min(1).max(100), shared: z.boolean() });

/** Choosing what an owner sees is part of reviewing the work. */
export async function setOwnerPhotosAction(input: z.infer<typeof schema>): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requirePermission("operations.approve");
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choose at least one photo." };
  const organizationId = await requireOrgId();
  const userId = ctx.appUser?.id ?? null;
  const { taskId, attachmentIds, shared } = parsed.data;
  const changed = await setPhotosShared(organizationId, taskId, attachmentIds, shared, userId);
  if (changed === 0) return { ok: false, error: "Nothing changed. Refresh the page and try again." };
  await recordAuditEvent({
    organizationId,
    actorUserId: userId,
    action: shared ? "task.photos.share_with_owner" : "task.photos.withdraw_from_owner",
    entityType: "operation_task",
    entityId: taskId,
    after: { attachmentIds },
  });
  revalidatePath(`/dashboard/operations/tasks/${taskId}`);
  return { ok: true };
}
