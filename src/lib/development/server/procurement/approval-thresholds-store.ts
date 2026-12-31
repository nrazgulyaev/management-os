import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { requireDb } from "@/lib/db/client";
import { approvalThresholds, type ApprovalThreshold } from "@/lib/db/schema/procurement";

/**
 * Approval limits of one company. Rows without a company are the standard set:
 * a company uses it until its first change, which copies the set to the company.
 */

type Db = ReturnType<typeof requireDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const ownedBy = (organizationId: string) => eq(approvalThresholds.organizationId, organizationId);

export async function companyThresholds(db: Db | Tx, organizationId: string): Promise<ApprovalThreshold[]> {
  const own = await db.select().from(approvalThresholds).where(ownedBy(organizationId))
    .orderBy(approvalThresholds.thresholdType, approvalThresholds.amountMinorMin);
  // Switched-off rows count too: a company that removed every limit must not fall back to the standard set.
  const rows = own.length > 0
    ? own
    : await db.select().from(approvalThresholds).where(isNull(approvalThresholds.organizationId))
        .orderBy(approvalThresholds.thresholdType, approvalThresholds.amountMinorMin);
  return rows.filter((r) => r.isActive);
}

/**
 * Gives the company its own copy of the standard set, once. Returns where each
 * standard row went, because the page still holds the standard ids at that moment.
 */
export async function ensureOwnThresholds(tx: Tx, organizationId: string): Promise<Map<string, string>> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"approval_thresholds:" + organizationId}, 0))`);
  const [own] = await tx.select({ id: approvalThresholds.id }).from(approvalThresholds).where(ownedBy(organizationId)).limit(1);
  if (own) return new Map();
  const standard = await tx.select().from(approvalThresholds)
    .where(and(isNull(approvalThresholds.organizationId), eq(approvalThresholds.isActive, true)));
  if (standard.length === 0) return new Map();
  const copies = standard.map((r) => ({ ...r, id: randomUUID(), organizationId }));
  await tx.insert(approvalThresholds).values(copies);
  return new Map(standard.map((r, i) => [r.id, copies[i].id]));
}

/** Changes one limit of the company. Another company's limit reads as not found. */
export async function patchCompanyThreshold(
  db: Db,
  organizationId: string,
  id: string,
  patch: Partial<typeof approvalThresholds.$inferInsert>,
): Promise<void> {
  await db.transaction(async (tx) => {
    const copied = await ensureOwnThresholds(tx, organizationId);
    const done = await tx.update(approvalThresholds).set({ ...patch, updatedAt: new Date() })
      .where(and(eq(approvalThresholds.id, copied.get(id) ?? id), ownedBy(organizationId)))
      .returning({ id: approvalThresholds.id });
    if (done.length === 0) throw new Error("This limit was not found. Refresh the page and try again.");
  });
}
