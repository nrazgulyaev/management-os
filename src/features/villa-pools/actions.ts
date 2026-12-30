"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, or, gte } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { villaPoolMembers, villaPools } from "@/lib/db/schema/villa-pools";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { parseAmount } from "@/features/payout-matching/pure";
import { poolableVillas } from "./queries";

type Result = { ok: true } | { ok: false; error: string };
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function actor() {
  const ctx = await requirePermission("finance.write");
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}
const first = (e: z.ZodError) => e.issues[0]?.message ?? "Check the form.";
const refresh = () => revalidatePath("/dashboard/finance", "layout");

const day = z.string().date("Enter a date.");
const terms = {
  name: z.string().trim().min(2, "Name the pool.").max(80),
  cleaningsPerWeek: z.string().trim().regex(/^\d{1,2}([.,]\d)?$/, "Enter the cleanings a week as a number, for example 2."),
  /** Rupiah; empty = cleanings above the norm are not charged by themselves. */
  extraCleaning: z.string().trim().max(24),
};
const createSchema = z.object({ ...terms, projectId: z.string().uuid("Choose a complex."), villaIds: z.array(z.string().uuid()).min(2, "A pool needs at least two villas.").max(100), from: day });
const editSchema = z.object({ ...terms, poolId: z.string().uuid() });

function readTerms(d: { name: string; cleaningsPerWeek: string; extraCleaning: string }) {
  const price = d.extraCleaning ? parseAmount(d.extraCleaning) : null;
  if (d.extraCleaning && (price === null || price <= 0n)) return null;
  return { name: d.name, cleaningsPerWeek: d.cleaningsPerWeek.replace(",", "."), extraCleaningMinor: price };
}

/** The villa is already in a pool on some of those days: the database refuses it. */
const taken = (e: unknown) => /villa_pool_members_one_pool/.test(`${(e as Error)?.message} ${(e as { cause?: Error })?.cause?.message ?? ""}`);
const TAKEN = "One of these villas is already in a pool on those days. Take it out of that pool first.";

export async function createPoolAction(input: z.input<typeof createSchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = createSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const values = readTerms(p.data);
  if (!values) return no("The price of a cleaning cannot be read.");
  const here = (await poolableVillas(organizationId)).filter((v) => v.projectId === p.data.projectId).map((v) => v.id);
  const villaIds = [...new Set(p.data.villaIds)];
  if (!villaIds.every((id) => here.includes(id))) return no("All villas of a pool must be in the same complex.");
  try {
    const id = await requireDb().transaction(async (tx) => {
      const [pool] = await tx.insert(villaPools).values({ organizationId, projectId: p.data.projectId, ...values, createdBy: by }).returning({ id: villaPools.id });
      await tx.insert(villaPoolMembers).values(villaIds.map((villaId) => ({ organizationId, poolId: pool!.id, villaId, fromDate: p.data.from, createdBy: by })));
      return pool!.id;
    });
    await recordAuditEvent({ organizationId, actorUserId: by, action: "villa_pool.create", entityType: "villa_pool", entityId: id, after: p.data });
  } catch (e) {
    if (taken(e)) return no(TAKEN);
    throw e;
  }
  refresh();
  return { ok: true };
}

const minePool = (organizationId: string, poolId: string) => and(eq(villaPools.id, poolId), eq(villaPools.organizationId, organizationId));

export async function editPoolAction(input: z.input<typeof editSchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = editSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const values = readTerms(p.data);
  if (!values) return no("The price of a cleaning cannot be read.");
  const rows = await requireDb().update(villaPools).set({ ...values, updatedAt: new Date() }).where(minePool(organizationId, p.data.poolId)).returning({ id: villaPools.id });
  if (rows.length === 0) return no("Pool not found.");
  await recordAuditEvent({ organizationId, actorUserId: by, action: "villa_pool.edit", entityType: "villa_pool", entityId: p.data.poolId, after: p.data });
  refresh();
  return { ok: true };
}

const membersSchema = z.object({ poolId: z.string().uuid(), villaIds: z.array(z.string().uuid()).max(100), day });

/**
 * Sets who is in the pool: villas that are new start on `day`, villas that are gone had
 * their last day the day before. Days before `day` stay as they were.
 */
export async function setPoolVillasAction(input: z.input<typeof membersSchema>): Promise<Result> {
  const { organizationId, by } = await actor();
  const p = membersSchema.safeParse(input);
  if (!p.success) return no(first(p.error));
  const { poolId, day: from } = p.data;
  const db = requireDb();
  const [pool] = await db.select({ projectId: villaPools.projectId }).from(villaPools).where(minePool(organizationId, poolId)).limit(1);
  if (!pool) return no("Pool not found.");
  const wanted = new Set(p.data.villaIds);
  const here = (await poolableVillas(organizationId)).filter((v) => v.projectId === pool.projectId).map((v) => v.id);
  if (![...wanted].every((id) => here.includes(id))) return no("All villas of a pool must be in the same complex.");
  const before = new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10);
  const m = villaPoolMembers;
  try {
    const change = await db.transaction(async (tx) => {
      // Everyone who is in the pool on that day or joins later.
      const now = await tx.select().from(m).where(and(eq(m.poolId, poolId), or(isNull(m.toDate), gte(m.toDate, from)))).for("update");
      const out = now.filter((x) => !wanted.has(x.villaId));
      const never = out.filter((x) => x.fromDate >= from).map((x) => x.id);
      const ended = out.filter((x) => x.fromDate < from).map((x) => x.id);
      if (never.length) await tx.delete(m).where(inArray(m.id, never));
      if (ended.length) await tx.update(m).set({ toDate: before }).where(inArray(m.id, ended));
      const added = [...wanted].filter((id) => !now.some((x) => x.villaId === id));
      if (added.length) await tx.insert(m).values(added.map((villaId) => ({ organizationId, poolId, villaId, fromDate: from, createdBy: by })));
      return { added, removed: out.map((x) => x.villaId) };
    });
    await recordAuditEvent({ organizationId, actorUserId: by, action: "villa_pool.villas", entityType: "villa_pool", entityId: poolId, after: { from, ...change } });
  } catch (e) {
    if (taken(e)) return no(TAKEN);
    throw e;
  }
  refresh();
  return { ok: true };
}
