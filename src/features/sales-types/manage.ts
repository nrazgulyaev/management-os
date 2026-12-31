import "server-only";

import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import { channelConnections, channelReservations } from "@/lib/db/schema/channel-manager";
import { channelVillaLinks } from "@/lib/db/schema/channel-delivery";
import { villaSalesTypes, villaSalesTypeVillas } from "@/lib/db/schema/sales-types";
import { villaPools } from "@/lib/db/schema/villa-pools";
import { recordAuditEvent } from "@/features/audit/services";
import { poolableVillas } from "@/features/villa-pools/queries";
import { getSalesType, activeSalesTypes, typeMembers } from "./calendar";

/** Creating and changing types. Permission and the shape of the input are checked by the caller. */

export interface Actor {
  organizationId: string;
  userId: string | null;
}
type Result = { ok: true } | { ok: false; error: string };
const no = (error: string): { ok: false; error: string } => ({ ok: false, error });

export interface TypeInput {
  name: string;
  /** Its villas are the pool's. Null = the listed ones. */
  poolId: string | null;
  villaIds: string[];
  leadVillaId: string;
  settleDays: number;
}

/** What is wrong with this set of villas, or the complex they are in. */
async function checkVillas(actor: Actor, input: TypeInput, typeId: string | null): Promise<{ projectId: string; villaIds: string[] } | string> {
  const db = requireDb();
  const all = await poolableVillas(actor.organizationId);
  let villaIds = [...new Set(input.villaIds)];
  if (input.poolId) {
    const [pool] = await db
      .select({ id: villaPools.id, projectId: villaPools.projectId })
      .from(villaPools)
      .where(and(eq(villaPools.id, input.poolId), eq(villaPools.organizationId, actor.organizationId), isNull(villaPools.archivedAt)));
    if (!pool) return "The rental pool was not found.";
    villaIds = [...new Set((await typeMembers(db, [{ id: "new", villaPoolId: pool.id }])).map((m) => m.villaId))];
  }
  const picked = all.filter((v) => villaIds.includes(v.id));
  if (picked.length !== villaIds.length) return "One of the villas was not found.";
  if (picked.length < 2) return "A pool needs at least two villas.";
  if (new Set(picked.map((v) => v.projectId)).size > 1) return "All villas of a pool must be in the same complex.";
  if (!villaIds.includes(input.leadVillaId)) return "Choose a main villa that is in the pool.";
  const others = (await activeSalesTypes(db, actor.organizationId)).filter((t) => t.id !== typeId);
  const taken = (await typeMembers(db, others)).find((m) => villaIds.includes(m.villaId));
  if (taken) return `${taken.name} is already sold as ${others.find((t) => t.id === taken.salesTypeId)!.name}. A villa can be sold in one pool only.`;
  return { projectId: picked[0]!.projectId, villaIds };
}

export async function createSalesType(actor: Actor, input: TypeInput): Promise<Result> {
  const found = await checkVillas(actor, input, null);
  if (typeof found === "string") return no(found);
  const id = await requireDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(villaSalesTypes)
      .values({
        organizationId: actor.organizationId,
        projectId: found.projectId,
        name: input.name,
        villaPoolId: input.poolId,
        leadVillaId: input.leadVillaId,
        settleDays: input.settleDays,
        createdBy: actor.userId,
      })
      .returning({ id: villaSalesTypes.id });
    if (!input.poolId) await tx.insert(villaSalesTypeVillas).values(found.villaIds.map((villaId) => ({ villaId, salesTypeId: row!.id, organizationId: actor.organizationId })));
    return row!.id;
  });
  await recordAuditEvent({ organizationId: actor.organizationId, actorUserId: actor.userId, action: "villa_sales_type.create", entityType: "villa_sales_type", entityId: id, after: { ...input, villaIds: found.villaIds } });
  return { ok: true };
}

/** Whether it follows a pool is decided once: changing it would swap the villas under a listing that sells. */
export async function editSalesType(actor: Actor, id: string, input: Omit<TypeInput, "poolId">): Promise<Result> {
  const db = requireDb();
  const type = await getSalesType(db, actor.organizationId, id);
  if (!type || type.archivedAt) return no("The pool was not found.");
  const found = await checkVillas(actor, { ...input, poolId: type.villaPoolId }, id);
  if (typeof found === "string") return no(found);
  await db.transaction(async (tx) => {
    await tx
      .update(villaSalesTypes)
      .set({ name: input.name, leadVillaId: input.leadVillaId, settleDays: input.settleDays, updatedAt: new Date() })
      .where(and(eq(villaSalesTypes.id, id), eq(villaSalesTypes.organizationId, actor.organizationId)));
    if (type.villaPoolId) return;
    const had = (await tx.select({ id: villaSalesTypeVillas.villaId }).from(villaSalesTypeVillas).where(eq(villaSalesTypeVillas.salesTypeId, id))).map((r) => r.id);
    const gone = had.filter((v) => !found.villaIds.includes(v));
    const added = found.villaIds.filter((v) => !had.includes(v));
    if (gone.length) await tx.delete(villaSalesTypeVillas).where(and(eq(villaSalesTypeVillas.salesTypeId, id), inArray(villaSalesTypeVillas.villaId, gone)));
    if (added.length) await tx.insert(villaSalesTypeVillas).values(added.map((villaId) => ({ villaId, salesTypeId: id, organizationId: actor.organizationId })));
  });
  await recordAuditEvent({
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    action: "villa_sales_type.edit",
    entityType: "villa_sales_type",
    entityId: id,
    before: { name: type.name, leadVillaId: type.leadVillaId, settleDays: type.settleDays },
    after: { ...input, villaIds: found.villaIds },
  });
  return { ok: true };
}

/** Bookings stay in the villas they have. A type that a platform still sells cannot be ended. */
export async function archiveSalesType(actor: Actor, id: string): Promise<Result> {
  const db = requireDb();
  const type = await getSalesType(db, actor.organizationId, id);
  if (!type || type.archivedAt) return no("The pool was not found.");
  const done = await db.transaction(async (tx) => {
    // The same row going live locks, so a type never ends in the middle of it.
    const [link] = await tx.select({ mode: channelVillaLinks.mode }).from(channelVillaLinks).where(eq(channelVillaLinks.salesTypeId, id)).for("update");
    const [selling] = rowsOf<{ n: number }>(
      await tx.execute(sql`select count(*)::int as n from channel_connections where sales_type_id = ${id} and transport_account_id is not null and status in ('active', 'error')`),
    );
    if (link?.mode === "live" || selling!.n > 0) return false;
    await tx.delete(channelVillaLinks).where(eq(channelVillaLinks.salesTypeId, id));
    await tx.execute(sql`delete from channel_outbox where sales_type_id = ${id} and status in ('pending', 'needs_person')`);
    await tx
      .delete(channelConnections)
      .where(and(eq(channelConnections.salesTypeId, id), notExists(tx.select({ id: channelReservations.id }).from(channelReservations).where(eq(channelReservations.channelConnectionId, channelConnections.id)))));
    await tx.delete(villaSalesTypeVillas).where(eq(villaSalesTypeVillas.salesTypeId, id));
    await tx.update(villaSalesTypes).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(villaSalesTypes.id, id));
    return true;
  });
  if (!done) return no("Platforms sell this pool now. Disconnect them first, or they would keep selling nights nobody counts.");
  await recordAuditEvent({ organizationId: actor.organizationId, actorUserId: actor.userId, action: "villa_sales_type.archive", entityType: "villa_sales_type", entityId: id, before: { name: type.name } });
  return { ok: true };
}
