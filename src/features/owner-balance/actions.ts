"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { ownerBalanceEntries } from "@/lib/db/schema/finance";
import { ownerInOrg } from "@/lib/tenancy/ownership";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { recordAuditEvent } from "@/features/audit/services";
import type { ActionResult } from "@/features/projects/actions";
import { RECORD_KINDS, type RecordKind } from "./balance-pure";

const recordSchema = z.object({
  ownerId: z.string().uuid("Pick an owner."),
  what: z.enum(Object.keys(RECORD_KINDS) as [RecordKind, ...RecordKind[]]),
  amountMinor: z.string().regex(/^\d+$/, "Enter an amount above zero.").transform(BigInt).refine((v) => v > 0n, "Enter an amount above zero."),
  currency: z.string().length(3).toUpperCase(),
  entryDate: z.string().date("Pick a date."),
  note: z.string().trim().max(280).optional(),
});

/** The office records money that did not come from a statement: a top-up, what was owed before, a correction. */
export async function recordBalanceEntryAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await requirePermission("finance.approve_payout");
  const parsed = recordSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const d = parsed.data;
  const { kind, sign } = RECORD_KINDS[d.what];
  if (kind === "correction" && !d.note) {
    return { ok: false, error: "Please review the form.", fieldErrors: { note: ["Say what this correction is for. The owner sees it."] } };
  }
  const organizationId = await requireOrgId();
  if (!(await ownerInOrg(db, d.ownerId, organizationId))) return { ok: false, error: "Owner not found." };
  const me = await getCurrentAppUser();
  const [row] = await db
    .insert(ownerBalanceEntries)
    .values({
      organizationId,
      ownerId: d.ownerId,
      kind,
      amountMinor: sign * d.amountMinor,
      currency: d.currency,
      note: d.note || null,
      entryDate: d.entryDate,
      createdBy: me?.id ?? null,
    })
    .returning({ id: ownerBalanceEntries.id });
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: `owner_balance.${kind}`,
    entityType: "owner_balance_entry",
    entityId: row.id,
    after: { ownerId: d.ownerId, amountMinor: (sign * d.amountMinor).toString(), currency: d.currency, note: d.note ?? null },
  });
  revalidatePath("/dashboard/finance/balances");
  revalidatePath("/owner/balance");
  return { ok: true };
}
