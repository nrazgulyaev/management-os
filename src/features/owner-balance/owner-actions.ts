"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { payoutLines } from "@/lib/db/schema/finance";
import { payoutMethods } from "@/lib/db/schema/ownership";
import { formatMoneyMinor } from "@/lib/money";
import { requireOwnerWrite } from "@/features/owner-portal/require-owner-write";
import { getCurrentOwnerContext, getOwnerOrgId } from "@/features/owner-portal/owner-context";
import type { OwnerActionState } from "@/features/owner-portal/notification-prefs-types";
import { recordAuditEvent } from "@/features/audit/services";
import { queueNotification } from "@/features/notifications/services";
import { lockOwner, reserveRefusal } from "./ledger";

const requestSchema = z.object({
  amountMinor: z.string().regex(/^\d{1,17}$/, "Enter an amount.").transform(BigInt),
  currency: z.string().length(3).toUpperCase(),
  note: z.string().trim().max(500).optional(),
});

/** The owner asks to withdraw money. It becomes a payout that waits for the finance team's approval. */
export async function requestWithdrawalAction(_prev: OwnerActionState | null, formData: FormData): Promise<OwnerActionState> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return { ok: false, error: auth.error };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const parsed = requestSchema.safeParse({
    amountMinor: formData.get("amountMinor"),
    currency: formData.get("currency"),
    note: formData.get("note") ?? undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  const organizationId = await getOwnerOrgId(auth.ownerId);
  if (!organizationId) return { ok: false, error: "Could not find your management company." };
  const [method] = await db
    .select({ id: payoutMethods.id })
    .from(payoutMethods)
    .where(eq(payoutMethods.ownerId, auth.ownerId))
    .orderBy(desc(payoutMethods.isDefault), desc(payoutMethods.updatedAt))
    .limit(1);
  if (!method) return { ok: false, error: "Add the account to pay to first, under Settings." };

  const result = await db.transaction(async (tx): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    await lockOwner(tx, auth.ownerId);
    const refusal = await reserveRefusal(tx, organizationId, auth.ownerId, d.amountMinor, d.currency);
    if (refusal) return { ok: false, error: refusal };
    const [line] = await tx
      .insert(payoutLines)
      .values({
        organizationId,
        ownerId: auth.ownerId,
        payoutMethodId: method.id,
        amountMinor: d.amountMinor,
        currency: d.currency,
        status: "pending",
        onBalance: true,
        requestedAt: new Date(),
        ownerNote: d.note || null,
      })
      .returning({ id: payoutLines.id });
    return { ok: true, id: line.id };
  });
  if (!result.ok) return result;

  await recordAuditEvent({
    actorUserId: auth.appUserId,
    action: "owner_balance.withdrawal_requested",
    entityType: "payout_line",
    entityId: result.id,
    after: { amountMinor: d.amountMinor.toString(), currency: d.currency },
  });
  // The request is saved; a notification that fails must not undo it.
  const owner = await getCurrentOwnerContext();
  await queueNotification({
    recipientType: "role",
    organizationId,
    channel: "in_app",
    templateKey: "owner_balance.withdrawal_requested",
    title: "An owner asks to withdraw money",
    body: `${owner?.ownerName ?? "An owner"} asks for ${formatMoneyMinor(d.amountMinor, d.currency)}. Approve or decline it in Owner payouts.`,
    dedupeKey: `owner-withdrawal:${result.id}`,
    payload: { payoutLineId: result.id, recipientRole: "finance_manager" },
    priority: "high",
  }).catch((e) => console.error("[owner-balance] notification not queued", e));
  revalidateMoney();
  return { ok: true };
}

/** The owner calls off a request nobody has approved yet. */
export async function cancelWithdrawalAction(id: string): Promise<OwnerActionState> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return { ok: false, error: auth.error };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Request not found." };
  const done = await db
    .update(payoutLines)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(payoutLines.id, id),
        eq(payoutLines.ownerId, auth.ownerId),
        eq(payoutLines.status, "pending"),
        eq(payoutLines.onBalance, true),
        isNotNull(payoutLines.requestedAt),
      ),
    )
    .returning({ id: payoutLines.id });
  if (done.length === 0) return { ok: false, error: "This request is already being paid or closed." };
  await recordAuditEvent({
    actorUserId: auth.appUserId,
    action: "owner_balance.withdrawal_cancelled",
    entityType: "payout_line",
    entityId: id,
  });
  revalidateMoney();
  return { ok: true };
}

function revalidateMoney() {
  revalidatePath("/owner/balance");
  revalidatePath("/owner");
  revalidatePath("/dashboard/finance/payouts");
  revalidatePath("/dashboard/finance/balances");
}
