import "server-only";

import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import {
  inventoryMovements,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequestLines,
  purchaseRequests,
  suppliers,
  type PurchasePays,
  type VillaSplit,
} from "@/lib/db/schema/inventory";
import { expenseLines } from "@/lib/db/schema/finance";
import { appUsers } from "@/lib/db/schema/identity";
import { projects, villas } from "@/lib/db/schema/projects";
import type { WithSource } from "@/features/types";

export interface PurchaseRequestRow {
  id: string;
  requestCode: string;
  title: string;
  description: string | null;
  priority: string;
  status: string;
  projectName: string | null;
  supplierName: string | null;
  requestedByName: string | null;
  requiredBy: string | null;
  totalEstimatedMinor: bigint | null;
  currency: string | null;
  createdAt: string;
  lineCount: number;
}

export interface PurchaseRequestLineRow {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  estimatedUnitCostMinor: bigint | null;
  currency: string | null;
  itemId: string | null;
  notes: string | null;
  split: { code: string; quantity: number }[];
}

export interface PurchaseOrderRow {
  id: string;
  poCode: string;
  status: string;
  supplierName: string | null;
  projectName: string | null;
  totalMinor: bigint | null;
  currency: string | null;
  expectedDelivery: string | null;
  receivedAt: string | null;
  createdAt: string;
  lineCount: number;
  paidMinor: bigint | null;
  approvedMinor: bigint | null;
  /** At least one line without a price, so the total is not the whole sum. */
  unpriced: boolean;
  pays: PurchasePays | null;
  hasReceipt: boolean;
}

export interface PurchaseOrderLineRow {
  id: string;
  description: string;
  quantityOrdered: number;
  quantityReceived: number;
  unit: string;
  unitCostMinor: bigint | null;
  currency: string | null;
  itemId: string | null;
  split: { code: string; quantity: number }[];
}

/** Villa codes for the split of a line. Ids of another company resolve to nothing. */
async function splitCodes(organizationId: string, lines: { villaSplit: VillaSplit | null }[]) {
  const db = getDb();
  if (!db || !lines.some((l) => l.villaSplit?.length)) return () => [];
  const rows = await db.select({ id: villas.id, code: villas.unitCode }).from(villas).innerJoin(projects, eq(projects.id, villas.projectId)).where(eq(projects.organizationId, organizationId));
  const codes = new Map(rows.map((r) => [r.id, r.code]));
  return (split: VillaSplit | null) => (split ?? []).flatMap((x) => (codes.has(x.villaId) ? [{ code: codes.get(x.villaId)!, quantity: x.quantity }] : []));
}

const toNum = (v: string | number | null | undefined, f = 0) =>
  v === null || v === undefined ? f : typeof v === "number" ? v : parseFloat(v);

// -----------------------------------------------------------------------------
// Purchase requests
// -----------------------------------------------------------------------------

export async function listPurchaseRequests(opts?: {
  status?: string;
}): Promise<WithSource<PurchaseRequestRow>[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const where = opts?.status
    ? and(
        eq(purchaseRequests.organizationId, organizationId),
        eq(purchaseRequests.status, opts.status),
      )
    : eq(purchaseRequests.organizationId, organizationId);

  const rows = await db
    .select({
      r: purchaseRequests,
      supplierName: suppliers.name,
      projectName: projects.name,
      requestedByName: appUsers.fullName,
      lineCount: sql<number>`(SELECT count(*) FROM purchase_request_lines pl WHERE pl.request_id = ${purchaseRequests.id})`,
    })
    .from(purchaseRequests)
    .leftJoin(suppliers, eq(suppliers.id, purchaseRequests.supplierId))
    .leftJoin(projects, eq(projects.id, purchaseRequests.projectId))
    .leftJoin(appUsers, eq(appUsers.id, purchaseRequests.requestedBy))
    .where(where)
    .orderBy(desc(purchaseRequests.createdAt))
    .limit(200);

  return rows.map((r) => ({
    source: "db" as const,
    id: r.r.id,
    requestCode: r.r.requestCode,
    title: r.r.title,
    description: r.r.description,
    priority: r.r.priority,
    status: r.r.status,
    projectName: r.projectName,
    supplierName: r.supplierName,
    requestedByName: r.requestedByName,
    requiredBy: r.r.requiredBy,
    totalEstimatedMinor: r.r.totalEstimatedMinor,
    currency: r.r.currency,
    createdAt: r.r.createdAt.toISOString(),
    lineCount: Number(r.lineCount ?? 0),
  }));
}

export interface PurchaseRequestDetail {
  id: string;
  requestCode: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  supplierId: string | null;
  supplierName: string | null;
  projectName: string | null;
  villaCode: string | null;
  requestedByName: string | null;
  totalEstimatedMinor: bigint | null;
  currency: string | null;
  requiredBy: string | null;
  createdAt: string;
  requestedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  pays: PurchasePays | null;
  orders: { id: string; poCode: string; supplierName: string | null; status: string }[];
  lines: PurchaseRequestLineRow[];
}

export async function getPurchaseRequestById(id: string): Promise<PurchaseRequestDetail | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [r] = await db
    .select({
      r: purchaseRequests,
      supplierName: suppliers.name,
      projectName: projects.name,
      requestedByName: appUsers.fullName,
    })
    .from(purchaseRequests)
    .leftJoin(suppliers, eq(suppliers.id, purchaseRequests.supplierId))
    .leftJoin(projects, eq(projects.id, purchaseRequests.projectId))
    .leftJoin(appUsers, eq(appUsers.id, purchaseRequests.requestedBy))
    .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.organizationId, organizationId)))
    .limit(1);
  if (!r) return null;

  const lines = await db
    .select()
    .from(purchaseRequestLines)
    .where(eq(purchaseRequestLines.requestId, id))
    .orderBy(asc(purchaseRequestLines.createdAt), asc(purchaseRequestLines.description));
  const [codesOf, orders, [decider], [villa]] = await Promise.all([
    splitCodes(organizationId, lines),
    db
      .select({ id: purchaseOrders.id, poCode: purchaseOrders.poCode, status: purchaseOrders.status, supplierName: suppliers.name })
      .from(purchaseOrders)
      .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(and(eq(purchaseOrders.requestId, id), eq(purchaseOrders.organizationId, organizationId)))
      .orderBy(asc(purchaseOrders.poCode)),
    r.r.decidedBy ? db.select({ name: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, r.r.decidedBy)) : [],
    r.r.villaId ? db.select({ code: villas.unitCode }).from(villas).where(eq(villas.id, r.r.villaId)) : [],
  ]);

  return {
    id: r.r.id,
    requestCode: r.r.requestCode,
    title: r.r.title,
    description: r.r.description,
    status: r.r.status,
    priority: r.r.priority,
    supplierId: r.r.supplierId,
    supplierName: r.supplierName,
    projectName: r.projectName,
    villaCode: villa?.code ?? null,
    requestedBy: r.r.requestedBy,
    decidedByName: decider?.name ?? null,
    decidedAt: r.r.decidedAt?.toISOString() ?? null,
    pays: r.r.pays,
    orders,
    requestedByName: r.requestedByName,
    totalEstimatedMinor: r.r.totalEstimatedMinor,
    currency: r.r.currency,
    requiredBy: r.r.requiredBy,
    createdAt: r.r.createdAt.toISOString(),
    lines: lines.map((l) => ({
      id: l.id,
      description: l.description,
      quantity: toNum(l.quantity),
      unit: l.unit,
      estimatedUnitCostMinor: l.estimatedUnitCostMinor,
      currency: l.currency,
      itemId: l.itemId,
      notes: l.notes,
      split: codesOf(l.villaSplit),
    })),
  };
}

// -----------------------------------------------------------------------------
// Purchase orders
// -----------------------------------------------------------------------------

export async function listPurchaseOrders(): Promise<WithSource<PurchaseOrderRow>[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const rows = await db
    .select({
      p: purchaseOrders,
      supplierName: suppliers.name,
      projectName: projects.name,
      lineCount: sql<number>`(SELECT count(*) FROM purchase_order_lines pl WHERE pl.purchase_order_id = ${purchaseOrders.id})`,
      unpriced: sql<boolean>`EXISTS (SELECT 1 FROM purchase_order_lines pl WHERE pl.purchase_order_id = ${purchaseOrders.id} AND pl.unit_cost_minor IS NULL)`,
    })
    .from(purchaseOrders)
    .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .leftJoin(projects, eq(projects.id, purchaseOrders.projectId))
    .where(eq(purchaseOrders.organizationId, organizationId))
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(200);

  return rows.map((r) => ({
    source: "db" as const,
    id: r.p.id,
    poCode: r.p.poCode,
    status: r.p.status,
    supplierName: r.supplierName,
    projectName: r.projectName,
    totalMinor: r.p.totalMinor,
    currency: r.p.currency,
    expectedDelivery: r.p.expectedDelivery,
    receivedAt: r.p.receivedAt?.toISOString() ?? null,
    createdAt: r.p.createdAt.toISOString(),
    lineCount: Number(r.lineCount ?? 0),
    paidMinor: r.p.paidMinor,
    approvedMinor: r.p.approvedMinor,
    unpriced: r.unpriced,
    pays: r.p.pays,
    hasReceipt: r.p.receiptPath !== null,
  }));
}

export interface PurchaseOrderDetail {
  id: string;
  poCode: string;
  status: string;
  supplierId: string | null;
  supplierName: string | null;
  projectName: string | null;
  expectedDelivery: string | null;
  receivedAt: string | null;
  totalMinor: bigint | null;
  currency: string | null;
  notes: string | null;
  createdAt: string;
  projectId: string | null;
  villaCode: string | null;
  orderedBy: string | null;
  approvedMinor: bigint | null;
  pays: PurchasePays | null;
  paidMinor: bigint | null;
  paidOn: string | null;
  payMethod: string | null;
  receiptName: string | null;
  supplierContact: string | null;
  supplierPhone: string | null;
  supplierTerms: string | null;
  /** Who did each step and when. A null name on "approved" means the limit let it through. */
  trail: { step: "asked" | "approved" | "ordered" | "arrived" | "paid"; who: string | null; at: string | null }[];
  /** Where the money went after the payment. */
  costs: { villaCode: string | null; description: string; amountMinor: bigint; currency: string }[];
  lines: PurchaseOrderLineRow[];
}

export async function getPurchaseOrderById(id: string): Promise<PurchaseOrderDetail | null> {
  const db = getDb();
  if (!db) return null;
  const organizationId = await requireOrgId();
  const [p] = await db
    .select({
      p: purchaseOrders,
      supplier: suppliers,
      projectName: projects.name,
    })
    .from(purchaseOrders)
    .leftJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .leftJoin(projects, eq(projects.id, purchaseOrders.projectId))
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.organizationId, organizationId)))
    .limit(1);
  if (!p) return null;

  const lines = await db
    .select()
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.purchaseOrderId, id))
    .orderBy(asc(purchaseOrderLines.createdAt), asc(purchaseOrderLines.description));
  const [codesOf, [request], [arrival], [villa], costs] = await Promise.all([
    splitCodes(organizationId, lines),
    p.p.requestId ? db.select({ by: purchaseRequests.requestedBy, at: purchaseRequests.createdAt }).from(purchaseRequests).where(eq(purchaseRequests.id, p.p.requestId)) : [],
    db
      .select({ by: inventoryMovements.createdBy, at: inventoryMovements.createdAt })
      .from(inventoryMovements)
      .where(and(eq(inventoryMovements.purchaseOrderId, id), eq(inventoryMovements.organizationId, organizationId)))
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(1),
    p.p.villaId ? db.select({ code: villas.unitCode }).from(villas).where(eq(villas.id, p.p.villaId)) : [],
    db
      .select({ villaCode: villas.unitCode, description: expenseLines.description, amountMinor: expenseLines.amountMinor, currency: expenseLines.currency })
      .from(expenseLines)
      .leftJoin(villas, eq(villas.id, expenseLines.villaId))
      .where(and(eq(expenseLines.purchaseOrderId, id), eq(expenseLines.status, "posted")))
      .orderBy(asc(villas.unitCode), desc(expenseLines.amountMinor)),
  ]);
  const ids = [request?.by, p.p.approvedBy, p.p.orderedBy, arrival?.by, p.p.paidBy].filter((x): x is string => Boolean(x));
  const names = new Map(ids.length ? (await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers).where(inArray(appUsers.id, ids))).map((u) => [u.id, u.name]) : []);
  const who = (uid: string | null | undefined) => (uid ? (names.get(uid) ?? null) : null);
  const trail: PurchaseOrderDetail["trail"] = [
    { step: "asked", who: who(request ? request.by : p.p.orderedBy), at: (request?.at ?? p.p.createdAt).toISOString() },
    { step: "approved", who: who(p.p.approvedBy), at: p.p.approvedAt?.toISOString() ?? null },
    { step: "ordered", who: p.p.status === "draft" ? null : who(p.p.orderedBy), at: p.p.status === "draft" ? null : (p.p.orderedAt?.toISOString() ?? null) },
    { step: "arrived", who: who(arrival?.by), at: p.p.receivedAt?.toISOString() ?? null },
    { step: "paid", who: who(p.p.paidBy), at: p.p.paidOn },
  ];

  return {
    id: p.p.id,
    poCode: p.p.poCode,
    status: p.p.status,
    supplierId: p.p.supplierId,
    supplierName: p.supplier?.name ?? null,
    supplierContact: p.supplier?.contactName ?? null,
    supplierPhone: p.supplier?.whatsapp ?? p.supplier?.phone ?? null,
    supplierTerms: p.supplier?.paymentTerms ?? null,
    projectId: p.p.projectId,
    villaCode: villa?.code ?? null,
    orderedBy: p.p.orderedBy,
    approvedMinor: p.p.approvedMinor,
    pays: p.p.pays,
    paidMinor: p.p.paidMinor,
    paidOn: p.p.paidOn,
    payMethod: p.p.payMethod,
    receiptName: p.p.receiptPath ? (p.p.receiptName ?? "Receipt") : null,
    trail,
    costs,
    projectName: p.projectName,
    expectedDelivery: p.p.expectedDelivery,
    receivedAt: p.p.receivedAt?.toISOString() ?? null,
    totalMinor: p.p.totalMinor,
    currency: p.p.currency,
    notes: p.p.notes,
    createdAt: p.p.createdAt.toISOString(),
    lines: lines.map((l) => ({
      id: l.id,
      description: l.description,
      quantityOrdered: toNum(l.quantityOrdered),
      quantityReceived: toNum(l.quantityReceived),
      unit: l.unit,
      unitCostMinor: l.unitCostMinor,
      currency: l.currency,
      itemId: l.itemId,
      split: codesOf(l.villaSplit),
    })),
  };
}

// -----------------------------------------------------------------------------
// Daily counters
// -----------------------------------------------------------------------------

export async function nextProcurementCounter(prefix: "PR" | "PO", tx?: Pick<NonNullable<ReturnType<typeof getDb>>, "select">): Promise<number> {
  const db = tx ?? getDb();
  if (!db) return 1;
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const pattern = `${prefix}-${today}-%`;
  if (prefix === "PR") {
    const [r] = await db
      .select({ count: sql<number>`count(*)` })
      .from(purchaseRequests)
      .where(sql`${purchaseRequests.requestCode} like ${pattern}`);
    return Number(r?.count ?? 0) + 1;
  }
  const [r] = await db
    .select({ count: sql<number>`count(*)` })
    .from(purchaseOrders)
    .where(sql`${purchaseOrders.poCode} like ${pattern}`);
  return Number(r?.count ?? 0) + 1;
}
