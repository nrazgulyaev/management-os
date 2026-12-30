"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { inventoryItems, inventoryLocations, inventoryStockLevels, purchaseRequestLines, purchaseRequests, supplierPrices, suppliers, villaEquipment } from "@/lib/db/schema/inventory";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { applyMovement } from "@/features/inventory/apply-movement";
import { itemTypeEnum } from "@/features/inventory/schema";
import { asNumber } from "@/features/inventory/stock";
import { sheetVillas } from "@/features/expenses/queries";
import { buildPurchaseRequestCode } from "./codes";
import { loadEquipment, ofProject } from "./equipment";
import { villaPlace } from "./places";
import { latestPrices } from "./prices";
import { PER_KEYS, USUAL_LIST, lineSum, planHandOut, planPurchase } from "./purchase-pure";
import { nextProcurementCounter } from "./services";

type Done = { ok: true; message?: string; redirectTo?: string };
type Fail = { ok: false; error: string };
export type Result = Done | Fail;
const no = (error: string): Fail => ({ ok: false, error });

/** Thrown inside a transaction to undo it and tell the person why. */
class Refused extends Error {}
async function refusable(run: () => Promise<Done>): Promise<Result> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Refused) return no(e.message);
    throw e;
  }
}

async function actor(permission: string) {
  const ctx = await requirePermission(permission);
  return { organizationId: await requireOrgId(), by: ctx.appUser?.id ?? null };
}

function refresh() {
  revalidatePath("/dashboard/inventory", "layout");
  revalidatePath("/dashboard/procurement", "layout");
}

const uuid = z.string().uuid();
const amount = z.coerce.number().positive().max(100_000);

/** Puts the usual things on the list. Items that exist under the same name are used as they are. */
export async function startUsualListAction(): Promise<Result> {
  const { organizationId, by } = await actor("procurement.write");
  await requirePermission("inventory.write");
  await requireDb().transaction(async (tx) => {
    const known = await tx.select({ id: inventoryItems.id, name: inventoryItems.name }).from(inventoryItems).where(and(eq(inventoryItems.organizationId, organizationId), eq(inventoryItems.status, "active")));
    const byName = new Map(known.map((i) => [i.name.trim().toLowerCase(), i.id]));
    const fresh = USUAL_LIST.filter((u) => !byName.has(u.name.toLowerCase()));
    if (fresh.length > 0) {
      const made = await tx
        .insert(inventoryItems)
        // Paid for at purchase, so using them must not bill the owner a second time.
        .values(fresh.map((u) => ({ organizationId, name: u.name, itemType: u.itemType, unit: u.unit, ownerChargeable: false })))
        .returning({ id: inventoryItems.id, name: inventoryItems.name });
      made.forEach((i) => byName.set(i.name.toLowerCase(), i.id));
    }
    await tx
      .insert(villaEquipment)
      .values(USUAL_LIST.map((u) => ({ organizationId, itemId: byName.get(u.name.toLowerCase())!, per: u.per, quantity: String(u.quantity) })))
      .onConflictDoNothing();
  });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "inventory.equipment.start", entityType: "villa_equipment", entityId: organizationId, after: { items: USUAL_LIST.length } });
  refresh();
  return { ok: true };
}

const listSchema = z.object({ name: z.string().trim().min(2).max(200), itemType: itemTypeEnum.default("equipment"), unit: z.string().trim().min(1).max(20).default("pcs"), per: z.enum(PER_KEYS), quantity: amount });

/** Adds a thing to the list, or changes how many of it a villa needs. */
export async function saveEquipmentAction(input: z.input<typeof listSchema>): Promise<Result> {
  const { organizationId, by } = await actor("procurement.write");
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) return no("Write what it is and how many.");
  const d = parsed.data;
  await requireDb().transaction(async (tx) => {
    let [item] = await tx
      .select({ id: inventoryItems.id })
      .from(inventoryItems)
      .where(and(eq(inventoryItems.organizationId, organizationId), eq(inventoryItems.status, "active"), sql`lower(trim(${inventoryItems.name})) = ${d.name.toLowerCase()}`))
      .limit(1);
    item ??= (await tx.insert(inventoryItems).values({ organizationId, name: d.name, itemType: d.itemType, unit: d.unit, ownerChargeable: false }).returning({ id: inventoryItems.id }))[0]!;
    const set = { per: d.per, quantity: String(d.quantity), updatedAt: new Date() };
    await tx.insert(villaEquipment).values({ organizationId, itemId: item.id, ...set }).onConflictDoUpdate({ target: [villaEquipment.organizationId, villaEquipment.itemId], set });
  });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "inventory.equipment.save", entityType: "villa_equipment", entityId: organizationId, after: d });
  refresh();
  return { ok: true };
}

export async function removeEquipmentAction(itemId: string): Promise<Result> {
  const { organizationId, by } = await actor("procurement.write");
  if (!uuid.safeParse(itemId).success) return no("Item not found.");
  await requireDb().delete(villaEquipment).where(and(eq(villaEquipment.organizationId, organizationId), eq(villaEquipment.itemId, itemId)));
  await recordAuditEvent({ organizationId, actorUserId: by, action: "inventory.equipment.remove", entityType: "inventory_item", entityId: itemId });
  refresh();
  return { ok: true };
}

const countSchema = z.object({ villaId: uuid, counts: z.array(z.object({ itemId: uuid, have: z.number().min(0).max(100_000) })).min(1).max(500) });

/** Somebody walked through the villa and counted. Each difference becomes a movement with a name and a time. */
export async function countVillaAction(input: z.input<typeof countSchema>): Promise<Result> {
  const { organizationId, by } = await actor("inventory.adjust");
  const parsed = countSchema.safeParse(input);
  if (!parsed.success) return no("Check the numbers.");
  const { villaId, counts } = parsed.data;
  if (!(await sheetVillas(organizationId)).some((v) => v.id === villaId)) return no("Villa not found.");
  return refusable(() =>
    requireDb().transaction(async (tx) => {
      const place = await villaPlace(tx, organizationId, villaId);
      const stock = await tx
        .select({ itemId: inventoryStockLevels.itemId, locationId: inventoryStockLevels.locationId, quantity: inventoryStockLevels.quantity })
        .from(inventoryStockLevels)
        .innerJoin(inventoryLocations, eq(inventoryLocations.id, inventoryStockLevels.locationId))
        .where(and(eq(inventoryLocations.villaId, villaId), eq(inventoryLocations.organizationId, organizationId), inArray(inventoryStockLevels.itemId, counts.map((c) => c.itemId))))
        .for("update", { of: inventoryStockLevels });
      let changed = 0;
      for (const c of counts) {
        const here = stock.filter((s) => s.itemId === c.itemId);
        let diff = c.have - here.reduce((s, x) => s + asNumber(x.quantity), 0);
        if (Math.abs(diff) < 0.0005) continue;
        changed += 1;
        const correct = async (toLocationId: string, quantity: number) => {
          const r = await applyMovement({ tx, itemId: c.itemId, type: "count_correction", quantity, toLocationId, reason: "Counted in the villa", actorUserId: by });
          if ("error" in r) throw new Refused(r.error);
        };
        // Less than the books say: empty the places of this villa one after another.
        for (const s of here) {
          if (diff >= 0) break;
          const take = Math.min(-diff, Math.max(0, asNumber(s.quantity)));
          if (take > 0) await correct(s.locationId, -take);
          diff += take;
        }
        if (Math.abs(diff) >= 0.0005) await correct(place, diff);
      }
      return { ok: true, message: changed === 0 ? "Everything is as it was." : `Saved: ${changed} ${changed === 1 ? "number" : "numbers"} changed.` };
    }),
  ).finally(refresh);
}

const brokenSchema = z.object({ villaId: uuid, itemId: uuid, quantity: amount, reason: z.string().trim().min(2).max(300) });

/** Broken, lost or worn out in a villa. The gap then shows up in the list of things to buy. */
export async function reportBrokenAction(input: z.input<typeof brokenSchema>): Promise<Result> {
  const { organizationId, by } = await actor("inventory.write");
  const parsed = brokenSchema.safeParse(input);
  if (!parsed.success) return no("Say how many and what happened.");
  const d = parsed.data;
  if (!(await sheetVillas(organizationId)).some((v) => v.id === d.villaId)) return no("Villa not found.");
  return refusable(() =>
    requireDb().transaction(async (tx) => {
      const stock = await tx
        .select({ locationId: inventoryStockLevels.locationId, quantity: inventoryStockLevels.quantity })
        .from(inventoryStockLevels)
        .innerJoin(inventoryLocations, eq(inventoryLocations.id, inventoryStockLevels.locationId))
        .where(and(eq(inventoryLocations.villaId, d.villaId), eq(inventoryLocations.organizationId, organizationId), eq(inventoryStockLevels.itemId, d.itemId)))
        .for("update", { of: inventoryStockLevels });
      let left = d.quantity;
      for (const s of stock) {
        const take = Math.min(left, Math.max(0, asNumber(s.quantity)));
        if (take <= 0) continue;
        const r = await applyMovement({ tx, itemId: d.itemId, type: "damage", quantity: take, fromLocationId: s.locationId, reason: d.reason, actorUserId: by });
        if ("error" in r) throw new Refused(r.error);
        left -= take;
      }
      if (left > 0) throw new Refused(`Only ${d.quantity - left} are listed in this villa. Count the villa first.`);
      return { ok: true };
    }),
  ).finally(refresh);
}

/** Carries what the store has to the villas that miss it. */
export async function handOutAction(projectId: string): Promise<Result> {
  const { organizationId, by } = await actor("inventory.write");
  if (!uuid.safeParse(projectId).success) return no("Complex not found.");
  return refusable(() =>
    requireDb().transaction(async (tx) => {
      // One hand-out at a time per company: the plan is read and carried out under the lock.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`handout:${organizationId}`}))`);
      const { cells, store } = ofProject(await loadEquipment(organizationId, tx), projectId);
      const moves = planHandOut(cells, store);
      if (moves.length === 0) throw new Refused("The store has nothing the villas are missing.");
      for (const m of moves) {
        const r = await applyMovement({ tx, itemId: m.itemId, type: "transfer", quantity: m.quantity, fromLocationId: m.fromLocationId, toLocationId: await villaPlace(tx, organizationId, m.villaId), reason: "Handed out to the villa", actorUserId: by });
        if ("error" in r) throw new Refused(r.error);
      }
      const pieces = moves.reduce((s, m) => s + m.quantity, 0);
      return { ok: true, message: `${pieces} ${pieces === 1 ? "thing" : "things"} moved to ${new Set(moves.map((m) => m.villaId)).size} villas.` };
    }),
  ).finally(refresh);
}

/** One request for everything the villas of a complex miss, with the best known prices filled in. */
export async function requestMissingAction(projectId: string, villaId?: string): Promise<Result> {
  const { organizationId, by } = await actor("procurement.write");
  if (!uuid.safeParse(projectId).success || (villaId !== undefined && !uuid.safeParse(villaId).success)) return no("Complex not found.");
  const result = await refusable(() =>
    requireDb().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`missing:${organizationId}`}))`);
      const e = await loadEquipment(organizationId, tx);
      const villas = e.villas.filter((v) => v.projectId === projectId);
      const one = villas.find((v) => v.id === villaId);
      if (villas.length === 0 || (villaId && !one)) throw new Refused("Complex not found.");
      const { cells, store, storeComing } = ofProject(e, projectId);
      // Planned for the whole complex, so one villa does not claim what the store keeps for its neighbours.
      const plan = planPurchase(cells, [...store, ...storeComing.map((s) => ({ ...s, locationId: "" }))])
        .map((l) => (one ? { ...l, split: l.split.filter((s) => s.villaId === one.id) } : l))
        .map((l) => ({ ...l, quantity: l.split.reduce((s, x) => s + x.quantity, 0) }))
        .filter((l) => l.quantity > 0);
      if (plan.length === 0) throw new Refused("Nothing to buy: what is missing is in the store or already on the way.");

      const prices = await latestPrices(organizationId, tx);
      const items = new Map(e.items.map((i) => [i.itemId, i]));
      const costs = await tx.select({ id: inventoryItems.id, cost: inventoryItems.unitCostMinor, currency: inventoryItems.currency }).from(inventoryItems).where(inArray(inventoryItems.id, plan.map((l) => l.itemId)));
      const lines = plan.map((l) => {
        const best = prices.filter((p) => p.itemId === l.itemId && p.currency === "IDR").sort((a, b) => (a.priceMinor < b.priceMinor ? -1 : 1))[0];
        const last = costs.find((c) => c.id === l.itemId && c.currency === "IDR")?.cost ?? null;
        return { ...l, unit: items.get(l.itemId)!.unit, name: items.get(l.itemId)!.name, price: best?.priceMinor ?? last };
      });
      const [request] = await tx
        .insert(purchaseRequests)
        .values({
          organizationId,
          requestCode: buildPurchaseRequestCode(await nextProcurementCounter("PR", tx)),
          title: one ? `Things missing in ${one.code}` : `Things missing in ${villas[0]!.projectName}`,
          projectId,
          villaId: one?.id ?? null,
          requestedBy: by,
          currency: "IDR",
          pays: "owner",
          totalEstimatedMinor: lines.reduce((s, l) => s + lineSum(l.quantity, l.price), 0n),
        })
        .returning({ id: purchaseRequests.id });
      await tx.insert(purchaseRequestLines).values(
        lines.map((l) => ({ organizationId, requestId: request!.id, itemId: l.itemId, description: l.name, quantity: String(l.quantity), unit: l.unit, estimatedUnitCostMinor: l.price, currency: "IDR", villaSplit: l.split })),
      );
      return { ok: true, redirectTo: `/dashboard/procurement/requests/${request!.id}` };
    }),
  );
  if (result.ok && result.redirectTo) {
    await recordAuditEvent({ organizationId, actorUserId: by, action: "procurement.request.create_missing", entityType: "purchase_request", entityId: result.redirectTo.split("/").pop()!, after: { projectId, villaId: villaId ?? null } });
  }
  refresh();
  return result;
}

const priceSchema = z.object({
  itemId: uuid,
  supplierId: uuid,
  priceMinor: z.string().regex(/^\d{1,15}$/).transform(BigInt).refine((v) => v > 0n),
  currency: z.string().regex(/^[A-Z]{3}$/),
  deliveryDays: z.literal("").transform(() => null).or(z.coerce.number().int().min(0).max(365)).nullish(),
  note: z.string().trim().max(300).optional(),
});

/** A price a supplier gave. The old one stays in the history. */
export async function saveSupplierPriceAction(_prev: Result | null, formData: FormData): Promise<Result> {
  const { organizationId, by } = await actor("procurement.write");
  const parsed = priceSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return no("Choose the item and the supplier, and write the price.");
  const d = parsed.data;
  const db = requireDb();
  const [[item], [supplier]] = await Promise.all([
    db.select({ id: inventoryItems.id }).from(inventoryItems).where(and(eq(inventoryItems.id, d.itemId), eq(inventoryItems.organizationId, organizationId))),
    db.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.id, d.supplierId), eq(suppliers.organizationId, organizationId))),
  ]);
  if (!item || !supplier) return no("This item or supplier was not found.");
  const [row] = await db.insert(supplierPrices).values({ organizationId, ...d, deliveryDays: d.deliveryDays ?? null, note: d.note || null, createdBy: by }).returning({ id: supplierPrices.id });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "procurement.price.save", entityType: "supplier_price", entityId: row!.id, after: { ...d, priceMinor: d.priceMinor.toString() } });
  refresh();
  return { ok: true };
}
