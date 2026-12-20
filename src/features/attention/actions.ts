"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { ATTENTION_KINDS, itemKey, snoozeUntil, type AttentionKind } from "./attention-pure";
import { collectAttentionItems } from "./attention-signals";
import { deleteItemState, upsertItemState } from "./attention-store";

/**
 * Per-user snooze / dismiss. The item is RE-RESOLVED server-side from the
 * caller's org (never trusted from the client), which both proves the entity
 * belongs to the org and supplies the authoritative state fingerprint.
 */

type Result = { ok: true } | { ok: false; error: string };

const target = z.object({
  kind: z.enum(ATTENTION_KINDS),
  entityId: z.string().uuid(),
});

async function resolve(kind: AttentionKind, entityId: string) {
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const userId = user.appUser?.id ?? null;
  if (!userId) return null;
  const { items } = await collectAttentionItems(organizationId);
  const item = items.find((i) => i.key === itemKey(kind, entityId));
  return { organizationId, userId, item };
}

export async function snoozeAttentionItemAction(input: {
  kind: AttentionKind;
  entityId: string;
  preset: "1d" | "3d" | "7d" | "14d";
}): Promise<Result> {
  const p = target.extend({ preset: z.enum(["1d", "3d", "7d", "14d"]) }).safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const r = await resolve(p.data.kind, p.data.entityId);
  if (!r) return { ok: false, error: "Sign in required." };
  if (!r.item) return { ok: false, error: "This is no longer an open issue." };
  const until = snoozeUntil(p.data.preset, new Date());
  if (!until) return { ok: false, error: "Invalid snooze." };
  await upsertItemState({
    organizationId: r.organizationId,
    userId: r.userId,
    item: r.item,
    action: "snoozed",
    snoozedUntil: until,
  });
  revalidatePath("/dashboard/attention");
  return { ok: true };
}

export async function dismissAttentionItemAction(input: { kind: AttentionKind; entityId: string }): Promise<Result> {
  const p = target.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const r = await resolve(p.data.kind, p.data.entityId);
  if (!r) return { ok: false, error: "Sign in required." };
  if (!r.item) return { ok: false, error: "This is no longer an open issue." };
  await upsertItemState({
    organizationId: r.organizationId,
    userId: r.userId,
    item: r.item,
    action: "dismissed",
    snoozedUntil: null,
  });
  revalidatePath("/dashboard/attention");
  return { ok: true };
}

export async function restoreAttentionItemAction(input: { kind: AttentionKind; entityId: string }): Promise<Result> {
  const p = target.safeParse(input);
  if (!p.success) return { ok: false, error: "Invalid request." };
  const user = await requireInternalUser();
  const organizationId = await requireOrgId();
  const userId = user.appUser?.id ?? null;
  if (!userId) return { ok: false, error: "Sign in required." };
  await deleteItemState(organizationId, userId, itemKey(p.data.kind, p.data.entityId));
  revalidatePath("/dashboard/attention");
  return { ok: true };
}
