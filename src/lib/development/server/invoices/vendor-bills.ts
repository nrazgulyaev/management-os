import "server-only";

import { and, asc, desc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { devInvoices, devInvoiceLines } from "@/lib/db/schema/invoices";
import {
  materialPoLines,
  materialPurchaseOrders,
  vendors,
} from "@/lib/db/schema/site-operations";
import { projects } from "@/lib/db/schema/projects";
import { devBankAccounts, devCommitmentsLedger } from "@/lib/db/schema/dev-finance";
import { devSubcontractClaims } from "@/lib/db/schema/construction-money";
import { getFXAtDate } from "@/lib/development/server/fx";
import {
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from "@/lib/development/constants/investor-constants";
import { recordTransactionInTx } from "@/lib/development/server/transaction-core";
import { orgGlReady, postTransactionToGl } from "@/lib/development/server/general-ledger/construction-gl";
import {
  evaluateBillMatch,
  paymentNeedsOverride,
  receivedValueOf,
  BILL_MATCH_LABEL,
  type BillMatchResult,
} from "./vendor-bill-pure";
import {
  heldRetentionMinor,
  isAwaitingRetentionRelease,
  payableCapMinor,
  payableNowMinor,
} from "./retention-pure";

/**
 * Phase 4 #4 — vendor bills (accounts payable). A payable dev_invoice may
 * point at a material PO (related_po_id). This module:
 *   - snapshots the PO for a three-way match (PO ↔ goods received ↔ bill),
 *   - pays an invoice INSIDE one transaction: bank outflow (dev_transactions
 *     + balance), invoice paid/status, and — for a PO bill — the PO's paid
 *     amount + the budget commitment (category + related commitment).
 * Before this, "Record payment" only bumped paid_minor: no money left any
 * bank account and the budget never saw the actual.
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Executor = DB | Tx;

/** Bill statuses that no longer count as billed / payable. */
export const DEAD_BILL_STATUSES = ["cancelled", "voided"] as const;

export interface PoBillSnapshot {
  poId: string;
  poCode: string;
  vendorId: string | null;
  projectId: string;
  currency: string;
  status: string;
  totalOriginalMinor: bigint;
  receivedValueMinor: bigint;
  /** Subtotal of the PO's other live payable bills. */
  billedOtherMinor: bigint;
  commitmentLedgerId: string | null;
  totalUsdMinor: bigint;
  paidUsdMinor: bigint;
}

export async function loadPoBillSnapshot(
  db: Executor,
  organizationId: string,
  poId: string,
  excludeInvoiceId?: string,
): Promise<PoBillSnapshot | null> {
  const [po] = await db
    .select()
    .from(materialPurchaseOrders)
    .where(
      and(
        eq(materialPurchaseOrders.id, poId),
        eq(materialPurchaseOrders.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!po) return null;
  const lines = await db
    .select({
      quantityDelivered: materialPoLines.quantityDelivered,
      unitPriceOriginalMinor: materialPoLines.unitPriceOriginalMinor,
    })
    .from(materialPoLines)
    .where(
      and(
        eq(materialPoLines.poId, po.id),
        eq(materialPoLines.organizationId, organizationId),
      ),
    );
  const billedConds = [
    eq(devInvoices.organizationId, organizationId),
    eq(devInvoices.relatedPoId, po.id),
    eq(devInvoices.invoiceType, "payable"),
    notInArray(devInvoices.status, [...DEAD_BILL_STATUSES]),
  ];
  if (excludeInvoiceId) billedConds.push(ne(devInvoices.id, excludeInvoiceId));
  const [billed] = await db
    .select({ s: sql<string>`coalesce(sum(${devInvoices.subtotalMinor}), 0)::text` })
    .from(devInvoices)
    .where(and(...billedConds));
  const totalOriginalMinor = BigInt(po.totalAmountOriginalMinor);
  return {
    poId: po.id,
    poCode: po.poCode,
    vendorId: po.vendorId,
    projectId: po.projectId,
    currency: po.totalAmountCurrency,
    status: po.status,
    totalOriginalMinor,
    receivedValueMinor: receivedValueOf(
      lines.map((l) => ({
        quantityDelivered: l.quantityDelivered,
        unitPriceOriginalMinor: BigInt(l.unitPriceOriginalMinor ?? 0),
      })),
      { status: po.status, totalOriginalMinor },
    ),
    billedOtherMinor: BigInt(billed?.s ?? "0"),
    commitmentLedgerId: po.commitmentLedgerId,
    totalUsdMinor: BigInt(po.totalAmountUsdMinor),
    paidUsdMinor: BigInt(po.paidAmountUsdMinor),
  };
}

export function matchBill(snap: PoBillSnapshot, billSubtotal: bigint): BillMatchResult {
  return evaluateBillMatch({
    poTotal: snap.totalOriginalMinor,
    receivedValue: snap.receivedValueMinor,
    billedOther: snap.billedOtherMinor,
    billSubtotal,
  });
}

function fmt(minor: bigint, currency: string): string {
  const scale = currency === "USDT" ? 1_000_000 : 100;
  return `${(Number(minor) / scale).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

export function describeMatch(m: BillMatchResult, currency: string): string {
  if (m.status === "over_po") {
    return `${BILL_MATCH_LABEL.over_po} by ${fmt(m.overPoBy, currency)}.`;
  }
  if (m.status === "awaiting_receipt") {
    return `${BILL_MATCH_LABEL.awaiting_receipt}: ${fmt(m.aheadOfReceiptBy, currency)} billed but not yet received.`;
  }
  return BILL_MATCH_LABEL.matched;
}

// ---------------------------------------------------------------------------
// Payment
// ---------------------------------------------------------------------------

export interface PayInvoiceInput {
  invoiceId: string;
  amountMinor: bigint;
  bankAccountId: string;
  paymentDate: string;
  /** Required to pay a PO bill that is not matched (ahead of receipt / over PO). */
  overrideReason?: string | null;
}

export interface PayInvoiceResult {
  status: "partial_paid" | "paid";
  transactionCode: string;
  amountUsdMinor: string;
  match: BillMatchResult | null;
  overridden: boolean;
}

export class BillPaymentError extends Error {}

export async function payInvoiceInTx(
  tx: Tx,
  organizationId: string,
  input: PayInvoiceInput,
): Promise<PayInvoiceResult> {
  if (input.amountMinor <= BigInt(0)) throw new BillPaymentError("Payment must be > 0.");
  // Row lock: concurrent payments serialise, so two clicks can't both pass
  // the "would exceed total" check.
  const [inv] = await tx
    .select()
    .from(devInvoices)
    .where(
      and(
        eq(devInvoices.id, input.invoiceId),
        eq(devInvoices.organizationId, organizationId),
      ),
    )
    .for("update")
    .limit(1);
  if (!inv) throw new BillPaymentError("Invoice not found.");
  if ((DEAD_BILL_STATUSES as readonly string[]).includes(inv.status)) {
    throw new BillPaymentError(`Cannot record payment on a ${inv.status} invoice.`);
  }
  if (inv.invoiceType !== "payable" && inv.invoiceType !== "receivable") {
    throw new BillPaymentError(`Payments are recorded for payable / receivable invoices only.`);
  }
  const newPaid = BigInt(inv.paidMinor) + input.amountMinor;
  const total = BigInt(inv.totalMinor);
  if (newPaid > total) {
    throw new BillPaymentError(
      `Payment would exceed the invoice: ${fmt(newPaid, inv.currency)} > ${fmt(total, inv.currency)}.`,
    );
  }
  // Retention (0193): the held-back share is not payable until released.
  const retention = {
    totalMinor: total,
    paidMinor: BigInt(inv.paidMinor),
    retentionMinor: BigInt(inv.retentionMinor ?? 0),
    retentionReleasedMinor: BigInt(inv.retentionReleasedMinor ?? 0),
  };
  const held = heldRetentionMinor(retention);
  if (held > BigInt(0) && newPaid > payableCapMinor(retention)) {
    throw new BillPaymentError(
      `${fmt(held, inv.currency)} is held as retention until released. ` +
        `Payable now: ${fmt(payableNowMinor(retention), inv.currency)}.`,
    );
  }

  // Three-way match gate for PO bills.
  let snap: PoBillSnapshot | null = null;
  let match: BillMatchResult | null = null;
  let overridden = false;
  if (inv.invoiceType === "payable" && inv.relatedPoId) {
    snap = await loadPoBillSnapshot(tx, organizationId, inv.relatedPoId, inv.id);
    if (snap) {
      match = matchBill(snap, BigInt(inv.subtotalMinor));
      if (paymentNeedsOverride(match.status)) {
        const reason = (input.overrideReason ?? "").trim();
        if (reason.length < 5) {
          throw new BillPaymentError(
            `${describeMatch(match, inv.currency)} Give an override reason to pay anyway.`,
          );
        }
        overridden = true;
      }
    }
  }

  // FX for the USD actual: USD = 1, else the snapshot on/before the date.
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(inv.currency)) {
    throw new BillPaymentError(`Unsupported currency ${inv.currency}.`);
  }
  const fx =
    inv.currency === "USD"
      ? 1
      : await getFXAtDate(inv.currency as SupportedCurrency, input.paymentDate);
  if (!fx || !(fx > 0)) {
    throw new BillPaymentError(
      `No ${inv.currency}→USD rate on or before ${input.paymentDate}. Record an FX snapshot first.`,
    );
  }

  // Budget: the PO's commitment category wins; else the bill's first line
  // category. The actual then lands in budget-vs-actual for that category.
  let categoryId: string | null = null;
  let relatedCommitmentId: string | null = null;
  if (snap?.commitmentLedgerId) {
    const [c] = await tx
      .select({ categoryId: devCommitmentsLedger.categoryId })
      .from(devCommitmentsLedger)
      .where(
        and(
          eq(devCommitmentsLedger.id, snap.commitmentLedgerId),
          eq(devCommitmentsLedger.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (c) {
      categoryId = c.categoryId;
      relatedCommitmentId = snap.commitmentLedgerId;
    }
  }
  // A subcontract progress claim's bill books against its ledger commitment.
  if (!relatedCommitmentId) {
    const [cl] = await tx
      .select({
        commitmentId: devSubcontractClaims.commitmentId,
        categoryId: devCommitmentsLedger.categoryId,
      })
      .from(devSubcontractClaims)
      .innerJoin(devCommitmentsLedger, eq(devCommitmentsLedger.id, devSubcontractClaims.commitmentId))
      .where(
        and(
          eq(devSubcontractClaims.invoiceId, inv.id),
          eq(devSubcontractClaims.organizationId, organizationId),
          eq(devCommitmentsLedger.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (cl) {
      categoryId = cl.categoryId;
      relatedCommitmentId = cl.commitmentId;
    }
  }
  if (!categoryId) {
    const [line] = await tx
      .select({ categoryId: devInvoiceLines.costCategoryId })
      .from(devInvoiceLines)
      .where(
        and(
          eq(devInvoiceLines.invoiceId, inv.id),
          eq(devInvoiceLines.organizationId, organizationId),
        ),
      )
      .orderBy(asc(devInvoiceLines.lineNumber))
      .limit(1);
    categoryId = line?.categoryId ?? null;
  }

  let counterpartyName: string | null = null;
  if (inv.vendorId) {
    const [v] = await tx
      .select({ name: vendors.legalName })
      .from(vendors)
      .where(and(eq(vendors.id, inv.vendorId), eq(vendors.organizationId, organizationId)))
      .limit(1);
    counterpartyName = v?.name ?? null;
  }

  const txn = await recordTransactionInTx(tx, organizationId, {
    bankAccountId: input.bankAccountId,
    direction: inv.invoiceType === "payable" ? "outflow" : "inflow",
    categoryId,
    projectId: inv.projectId ?? snap?.projectId ?? null,
    unitId: inv.unitId ?? null,
    relatedCommitmentId,
    relatedInvoiceId: inv.id,
    amountMinor: input.amountMinor,
    currency: inv.currency as SupportedCurrency,
    fxRateAtTransaction: fx.toFixed(8),
    counterpartyName,
    transactionDate: input.paymentDate,
    description: `${inv.invoiceType === "payable" ? "Bill" : "Invoice"} ${inv.invoiceNumber}${snap ? ` (PO ${snap.poCode})` : ""}`,
    externalReference: inv.invoiceNumber,
    notes: overridden ? `[MATCH OVERRIDE] ${input.overrideReason}` : null,
  });

  // GL (Phase 4 #4): accrue the bill if needed + clear AP for this payment,
  // in the same transaction. Orgs without a chart of accounts are skipped.
  if (await orgGlReady(tx, organizationId)) {
    await postTransactionToGl(tx, organizationId, txn.id);
  }

  const status: "partial_paid" | "paid" = newPaid >= total ? "paid" : "partial_paid";
  await tx
    .update(devInvoices)
    .set({
      paidMinor: newPaid,
      status,
      statusChangedAt: new Date(),
      updatedAt: new Date(),
      internalNotes: overridden
        ? sql`COALESCE(${devInvoices.internalNotes} || E'\n', '') || ${`[MATCH OVERRIDE ${input.paymentDate}] ${input.overrideReason}`}`
        : undefined,
    })
    .where(and(eq(devInvoices.id, inv.id), eq(devInvoices.organizationId, organizationId)));

  // Keep the PO's payment state in step (it is what the procurement desk
  // and the PO page read).
  if (snap) {
    const paidUsd = snap.paidUsdMinor + BigInt(txn.amountUsdMinor);
    await tx
      .update(materialPurchaseOrders)
      .set({
        paidAmountUsdMinor: paidUsd,
        paymentStatus: paidUsd >= snap.totalUsdMinor ? "paid" : "partially_paid",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(materialPurchaseOrders.id, snap.poId),
          eq(materialPurchaseOrders.organizationId, organizationId),
        ),
      );
  }

  return {
    status,
    transactionCode: txn.transactionCode,
    amountUsdMinor: txn.amountUsdMinor,
    match,
    overridden,
  };
}

// ---------------------------------------------------------------------------
// Retention release
// ---------------------------------------------------------------------------

export interface ReleaseRetentionInput {
  invoiceId: string;
  /** Defaults to everything still held. */
  amountMinor?: bigint | null;
  note: string;
  releasedBy: string | null;
}

/**
 * Release held retention so it becomes payable (then paid through the
 * normal "Pay bill" flow — the bank movement stays in one place). Locked:
 * two concurrent releases can't release more than is held.
 */
export async function releaseRetentionInTx(
  tx: Tx,
  organizationId: string,
  input: ReleaseRetentionInput,
): Promise<{ releasedMinor: bigint; stillHeldMinor: bigint; currency: string }> {
  const note = input.note.trim();
  if (note.length < 5) {
    throw new BillPaymentError("Give a reason for releasing retention (e.g. works accepted, defects period over).");
  }
  const [inv] = await tx
    .select()
    .from(devInvoices)
    .where(and(eq(devInvoices.id, input.invoiceId), eq(devInvoices.organizationId, organizationId)))
    .for("update")
    .limit(1);
  if (!inv) throw new BillPaymentError("Invoice not found.");
  if ((DEAD_BILL_STATUSES as readonly string[]).includes(inv.status)) {
    throw new BillPaymentError(`Cannot release retention on a ${inv.status} invoice.`);
  }
  const held = heldRetentionMinor({
    totalMinor: BigInt(inv.totalMinor),
    paidMinor: BigInt(inv.paidMinor),
    retentionMinor: BigInt(inv.retentionMinor),
    retentionReleasedMinor: BigInt(inv.retentionReleasedMinor),
  });
  if (held <= BigInt(0)) throw new BillPaymentError("No retention is held on this bill.");
  const amount = input.amountMinor ?? held;
  if (amount <= BigInt(0)) throw new BillPaymentError("Release amount must be > 0.");
  if (amount > held) {
    throw new BillPaymentError(
      `Only ${fmt(held, inv.currency)} is held; cannot release ${fmt(amount, inv.currency)}.`,
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  await tx
    .update(devInvoices)
    .set({
      retentionReleasedMinor: BigInt(inv.retentionReleasedMinor) + amount,
      retentionReleasedAt: new Date(),
      retentionReleasedBy: input.releasedBy,
      retentionReleaseNote: note,
      internalNotes: sql`COALESCE(${devInvoices.internalNotes} || E'\n', '') || ${`[RETENTION RELEASED ${today}] ${fmt(amount, inv.currency)} — ${note}`}`,
      updatedAt: new Date(),
    })
    .where(and(eq(devInvoices.id, inv.id), eq(devInvoices.organizationId, organizationId)));
  return { releasedMinor: amount, stillHeldMinor: held - amount, currency: inv.currency };
}

/** Retention % last used on a PO's live bills (form default for the next bill). */
async function lastRetentionPercentByPo(
  db: Executor,
  organizationId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      poId: devInvoices.relatedPoId,
      pct: devInvoices.retentionPercent,
      issued: devInvoices.issueDate,
    })
    .from(devInvoices)
    .where(
      and(
        eq(devInvoices.organizationId, organizationId),
        eq(devInvoices.invoiceType, "payable"),
        notInArray(devInvoices.status, [...DEAD_BILL_STATUSES]),
        sql`${devInvoices.relatedPoId} is not null`,
      ),
    )
    .orderBy(asc(devInvoices.issueDate));
  const m = new Map<string, string>();
  for (const r of rows) if (r.poId) m.set(r.poId, String(r.pct));
  return m;
}

/** True when the PO already has a live payable bill (pay through the bill). */
export async function poHasLiveBill(
  db: Executor,
  organizationId: string,
  poId: string,
): Promise<boolean> {
  const [b] = await db
    .select({ id: devInvoices.id })
    .from(devInvoices)
    .where(
      and(
        eq(devInvoices.organizationId, organizationId),
        eq(devInvoices.relatedPoId, poId),
        eq(devInvoices.invoiceType, "payable"),
        notInArray(devInvoices.status, [...DEAD_BILL_STATUSES]),
      ),
    )
    .limit(1);
  return !!b;
}

// ---------------------------------------------------------------------------
// Form options (pickers instead of raw UUID inputs)
// ---------------------------------------------------------------------------

export interface BillFormOptions {
  vendors: Array<{ id: string; name: string }>;
  projects: Array<{ id: string; name: string }>;
  purchaseOrders: Array<{
    id: string;
    poCode: string;
    vendorId: string | null;
    projectId: string;
    currency: string;
    totalOriginalMinor: string;
    status: string;
    /** Retention % used on this PO's earlier bills ("0" when none). */
    retentionPercent: string;
  }>;
}

export async function listBillFormOptions(
  db: DB,
  organizationId: string,
): Promise<BillFormOptions> {
  const [v, p, pos] = await Promise.all([
    db
      .select({ id: vendors.id, name: vendors.legalName })
      .from(vendors)
      .where(eq(vendors.organizationId, organizationId))
      .orderBy(asc(vendors.legalName))
      .limit(500),
    db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(eq(projects.organizationId, organizationId))
      .orderBy(asc(projects.name))
      .limit(500),
    db
      .select({
        id: materialPurchaseOrders.id,
        poCode: materialPurchaseOrders.poCode,
        vendorId: materialPurchaseOrders.vendorId,
        projectId: materialPurchaseOrders.projectId,
        currency: materialPurchaseOrders.totalAmountCurrency,
        totalOriginalMinor: materialPurchaseOrders.totalAmountOriginalMinor,
        status: materialPurchaseOrders.status,
      })
      .from(materialPurchaseOrders)
      .where(
        and(
          eq(materialPurchaseOrders.organizationId, organizationId),
          inArray(materialPurchaseOrders.status, [
            "ordered",
            "partially_delivered",
            "fully_delivered",
          ]),
        ),
      )
      .orderBy(desc(materialPurchaseOrders.orderDate))
      .limit(300),
  ]);
  const lastPct = await lastRetentionPercentByPo(db, organizationId);
  return {
    vendors: v,
    projects: p,
    purchaseOrders: pos.map((r) => ({
      ...r,
      totalOriginalMinor: String(r.totalOriginalMinor),
      retentionPercent: lastPct.get(r.id) ?? "0",
    })),
  };
}

// ---------------------------------------------------------------------------
// Invoice page: what the payment form needs
// ---------------------------------------------------------------------------

export interface InvoicePaymentContext {
  bankAccounts: Array<{ id: string; label: string }>;
  retention: {
    percent: string;
    retentionMinor: string;
    releasedMinor: string;
    heldMinor: string;
    /** What may be paid right now (outstanding minus held retention). */
    payableNowMinor: string;
    awaitingRelease: boolean;
    dueDate: string | null;
    releasedAt: string | null;
    releaseNote: string | null;
  };
  po: null | {
    id: string;
    poCode: string;
    matchStatus: BillMatchResult["status"];
    matchText: string;
    needsOverride: boolean;
    poTotalMinor: string;
    receivedMinor: string;
    billedCumulativeMinor: string;
  };
}

export async function getInvoicePaymentContext(
  db: DB,
  organizationId: string,
  inv: {
    id: string;
    currency: string;
    invoiceType: string;
    relatedPoId: string | null;
    subtotalMinor: bigint;
    totalMinor: bigint;
    paidMinor: bigint;
    retentionPercent: string;
    retentionMinor: bigint;
    retentionReleasedMinor: bigint;
    retentionDueDate: string | null;
    retentionReleasedAt: Date | null;
    retentionReleaseNote: string | null;
  },
): Promise<InvoicePaymentContext> {
  const rs = {
    totalMinor: BigInt(inv.totalMinor),
    paidMinor: BigInt(inv.paidMinor),
    retentionMinor: BigInt(inv.retentionMinor),
    retentionReleasedMinor: BigInt(inv.retentionReleasedMinor),
  };
  const retention: InvoicePaymentContext["retention"] = {
    percent: String(inv.retentionPercent),
    retentionMinor: rs.retentionMinor.toString(),
    releasedMinor: rs.retentionReleasedMinor.toString(),
    heldMinor: heldRetentionMinor(rs).toString(),
    payableNowMinor: payableNowMinor(rs).toString(),
    awaitingRelease: isAwaitingRetentionRelease(rs),
    dueDate: inv.retentionDueDate,
    releasedAt: inv.retentionReleasedAt ? inv.retentionReleasedAt.toISOString() : null,
    releaseNote: inv.retentionReleaseNote,
  };
  const accounts = await db
    .select({
      id: devBankAccounts.id,
      code: devBankAccounts.accountCode,
      name: devBankAccounts.accountName,
    })
    .from(devBankAccounts)
    .where(
      and(
        eq(devBankAccounts.organizationId, organizationId),
        eq(devBankAccounts.currency, inv.currency),
        eq(devBankAccounts.isActive, true),
      ),
    )
    .orderBy(asc(devBankAccounts.accountName));
  let po: InvoicePaymentContext["po"] = null;
  if (inv.invoiceType === "payable" && inv.relatedPoId) {
    const snap = await loadPoBillSnapshot(db, organizationId, inv.relatedPoId, inv.id);
    if (snap) {
      const m = matchBill(snap, BigInt(inv.subtotalMinor));
      po = {
        id: snap.poId,
        poCode: snap.poCode,
        matchStatus: m.status,
        matchText: describeMatch(m, snap.currency),
        needsOverride: paymentNeedsOverride(m.status),
        poTotalMinor: snap.totalOriginalMinor.toString(),
        receivedMinor: snap.receivedValueMinor.toString(),
        billedCumulativeMinor: m.billedCumulative.toString(),
      };
    }
  }
  return {
    bankAccounts: accounts.map((a) => ({ id: a.id, label: `${a.code} · ${a.name}` })),
    retention,
    po,
  };
}
