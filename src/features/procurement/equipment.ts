import "server-only";

import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import type { Tx } from "@/features/inventory/apply-movement";
import {
  inventoryItems,
  inventoryLocations,
  inventoryStockLevels,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequestLines,
  purchaseRequests,
  villaEquipment,
} from "@/lib/db/schema/inventory";
import { projects, villas } from "@/lib/db/schema/projects";
import { asNumber } from "@/features/inventory/stock";
import { needFor, splitRange, type EquipmentCell, type Per, type StoreStock } from "./purchase-pure";

export interface EquipmentItem {
  itemId: string;
  name: string;
  itemType: string;
  unit: string;
  per: Per;
  quantity: number;
}
export interface EquipmentVilla {
  id: string;
  code: string;
  name: string | null;
  projectId: string;
  projectName: string;
  bedrooms: number;
  bathrooms: number | null;
}
export interface Equipment {
  items: EquipmentItem[];
  villas: EquipmentVilla[];
  cells: EquipmentCell[];
  /** Everything that lies outside the villas. A place of one complex serves that complex only. */
  store: (StoreStock & { projectId: string | null })[];
  /** Ordered for the store, not for a villa. */
  storeComing: { itemId: string; projectId: string | null; quantity: number }[];
}

const TYPE_ORDER = ["linen", "towel", "amenity", "consumable", "appliance", "equipment", "furniture", "tool", "chemical", "spare_part"];

/** What every villa must have, what is there, and what is on the way. */
export async function loadEquipment(organizationId: string, db: ReturnType<typeof requireDb> | Tx = requireDb()): Promise<Equipment> {
  const [items, villaRows, stock, asked, ordered] = await Promise.all([
    db
      .select({ itemId: inventoryItems.id, name: inventoryItems.name, itemType: inventoryItems.itemType, unit: inventoryItems.unit, per: villaEquipment.per, quantity: villaEquipment.quantity })
      .from(villaEquipment)
      .innerJoin(inventoryItems, eq(inventoryItems.id, villaEquipment.itemId))
      .where(eq(villaEquipment.organizationId, organizationId))
      .orderBy(asc(inventoryItems.name)),
    db
      .select({ id: villas.id, code: villas.unitCode, name: villas.name, projectId: villas.projectId, projectName: projects.name, bedrooms: villas.bedrooms, bathrooms: villas.bathrooms, status: villas.status })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(eq(projects.organizationId, organizationId))
      .orderBy(asc(projects.name), asc(villas.unitCode)),
    db
      .select({ itemId: inventoryStockLevels.itemId, locationId: inventoryLocations.id, villaId: inventoryLocations.villaId, projectId: inventoryLocations.projectId, type: inventoryLocations.locationType, quantity: inventoryStockLevels.quantity })
      .from(inventoryStockLevels)
      .innerJoin(inventoryLocations, eq(inventoryLocations.id, inventoryStockLevels.locationId))
      .where(and(eq(inventoryLocations.organizationId, organizationId), eq(inventoryStockLevels.organizationId, organizationId))),
    db
      .select({ itemId: purchaseRequestLines.itemId, quantity: purchaseRequestLines.quantity, split: purchaseRequestLines.villaSplit, villaId: purchaseRequests.villaId, projectId: purchaseRequests.projectId })
      .from(purchaseRequestLines)
      .innerJoin(purchaseRequests, eq(purchaseRequests.id, purchaseRequestLines.requestId))
      .where(and(eq(purchaseRequests.organizationId, organizationId), inArray(purchaseRequests.status, ["draft", "submitted", "approved"]), isNotNull(purchaseRequestLines.itemId))),
    db
      .select({ itemId: purchaseOrderLines.itemId, quantity: purchaseOrderLines.quantityOrdered, received: purchaseOrderLines.quantityReceived, split: purchaseOrderLines.villaSplit, villaId: purchaseOrders.villaId, projectId: purchaseOrders.projectId })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
      .where(and(eq(purchaseOrders.organizationId, organizationId), inArray(purchaseOrders.status, ["draft", "sent", "confirmed", "partially_received"]), isNotNull(purchaseOrderLines.itemId))),
  ]);

  const have = new Map<string, number>();
  const coming = new Map<string, number>();
  const add = (m: Map<string, number>, villaId: string, itemId: string, n: number) => m.set(`${villaId}:${itemId}`, (m.get(`${villaId}:${itemId}`) ?? 0) + n);

  const store: Equipment["store"] = [];
  for (const s of stock) {
    const quantity = asNumber(s.quantity);
    if (s.villaId) add(have, s.villaId, s.itemId, quantity);
    else if (quantity > 0 && !["supplier", "disposal"].includes(s.type)) store.push({ locationId: s.locationId, itemId: s.itemId, projectId: s.projectId, quantity });
  }
  const storeComing: Equipment["storeComing"] = [];
  for (const l of [...asked.map((a) => ({ ...a, received: "0" })), ...ordered]) {
    const { villas: split, rest } = splitRange(l.split, asNumber(l.received), asNumber(l.quantity));
    for (const v of split) add(coming, v.villaId, l.itemId!, v.quantity);
    if (rest > 0) {
      if (l.villaId) add(coming, l.villaId, l.itemId!, rest);
      else storeComing.push({ itemId: l.itemId!, projectId: l.projectId, quantity: rest });
    }
  }

  const list = items
    .map((i) => ({ ...i, quantity: asNumber(i.quantity) }))
    .sort((a, b) => TYPE_ORDER.indexOf(a.itemType) - TYPE_ORDER.indexOf(b.itemType));
  const homes: EquipmentVilla[] = villaRows
    .filter((v) => v.status !== "archived")
    .map(({ status: _status, ...v }) => ({ ...v, bathrooms: v.bathrooms === null ? null : asNumber(v.bathrooms) }));
  const cells = list.flatMap((i) =>
    homes.map((v) => ({ villaId: v.id, itemId: i.itemId, need: needFor(v, i.per, i.quantity), have: have.get(`${v.id}:${i.itemId}`) ?? 0, coming: coming.get(`${v.id}:${i.itemId}`) ?? 0 })),
  );
  return { items: list, villas: homes, cells, store, storeComing };
}

/** The part of the picture that concerns one complex. */
export function ofProject(e: Equipment, projectId: string): Pick<Equipment, "cells" | "store" | "storeComing"> {
  const mine = new Set(e.villas.filter((v) => v.projectId === projectId).map((v) => v.id));
  const here = (x: { projectId: string | null }) => x.projectId === null || x.projectId === projectId;
  return { cells: e.cells.filter((c) => mine.has(c.villaId)), store: e.store.filter(here), storeComing: e.storeComing.filter(here) };
}

