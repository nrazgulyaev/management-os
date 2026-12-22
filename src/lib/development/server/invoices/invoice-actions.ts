"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { devInvoices, devInvoiceLines } from "@/lib/db/schema/invoices";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { investors } from "@/lib/db/schema/investor-capital";
import { assertRefsInOrg } from "@/lib/development/server/org-ownership";
import {
  BillPaymentError,
  describeMatch,
  loadPoBillSnapshot,
  matchBill,
  payInvoiceInTx,
  releaseRetentionInTx,
} from "./vendor-bills";
import { computeRetentionMinor, MAX_RETENTION_PERCENT } from "./retention-pure";
import {
  BILL_SOURCE,
  reverseGlEntry,
  UNLINKED_PAID_SOURCE,
} from "@/lib/development/server/general-ledger/construction-gl";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

/**
 * Invoice actions. Invoices live in PARALLEL with capital_commitments
 * — commitments are capital pledges, invoices are bills /
 * milestone-billings / capital-call invoices.
 */

const lineSchema = z.object({
  lineNumber: z.number().int().min(1),
  description: z.string().min(1).max(1000),
  quantity: z.union([z.number(), z.string()]).default(1),
  unitOfMeasure: z.string().max(50).optional(),
  unitPriceMinor: z.union([z.bigint(), z.string(), z.number()]),
  costCategoryId: z.string().uuid().optional(),
  unitId: z.string().uuid().optional(),
  taxTypeId: z.string().uuid().optional(),
  taxAmountMinor: z.union([z.bigint(), z.string(), z.number()]).optional(),
  isTaxIncluded: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
});

const createSchema = z.object({
  invoiceNumber: z.string().min(1).max(100),
  invoiceType: z.enum(["payable", "receivable", "investor_call", "internal"]),
  vendorId: z.string().uuid().optional(),
  buyerContactId: z.string().uuid().optional(),
  investorId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  unitId: z.string().uuid().optional(),
  relatedPoId: z.string().uuid().optional(),
  relatedCommitmentId: z.string().uuid().optional(),
  relatedLandInstallmentId: z.string().uuid().optional(),
  relatedPermitId: z.string().uuid().optional(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().length(3).default("USD"),
  taxTypeId: z.string().uuid().optional(),
  paymentTerms: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
  internalNotes: z.string().max(2000).optional(),
  /** Required to save a PO bill that exceeds the purchase order. */
  overPoReason: z.string().max(500).optional(),
  /** Retention / holdback % of the subtotal (vendor bills only). */
  retentionPercent: z.coerce.number().min(0).max(MAX_RETENTION_PERCENT).optional(),
  retentionDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  lines: z.array(lineSchema).min(1),
});

/**
 * Atomic: insert invoice header + all lines + compute subtotal/total
 * from line totals + line tax amounts. Header tax_total_minor +
 * total_minor are derived from lines so they always reconcile.
 */
export async function createInvoice(
  input: z.input<typeof createSchema>,
): Promise<{ id: string; lineCount: number; totalMinor: string }> {
  return userFacing(async () => {
  const parsed = createSchema.parse(input);
  const me = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();

  // SEC — every referenced row must belong to the caller's org ("use server"
  // = public RPC; the ids come from the client).
  await assertRefsInOrg(db, organizationId, {
    projectId: parsed.projectId ?? null,
    vendorId: parsed.vendorId ?? null,
    contactId: parsed.buyerContactId ?? null,
  });
  for (const catId of new Set(parsed.lines.map((l) => l.costCategoryId).filter(Boolean))) {
    await assertRefsInOrg(db, organizationId, { categoryId: catId as string });
  }
  if (parsed.investorId) {
    const [inv] = await db
      .select({ id: investors.id })
      .from(investors)
      .where(and(eq(investors.id, parsed.investorId), eq(investors.organizationId, organizationId)))
      .limit(1);
    if (!inv) throw new Error("investorId does not belong to your organization");
  }

  // Compute subtotal + tax_total from lines.
  let subtotal = 0n;
  let taxTotal = 0n;
  for (const l of parsed.lines) {
    const qty = Number(l.quantity ?? 1);
    const unit = toBig(l.unitPriceMinor);
    const lineSub = BigInt(Math.round(qty * Number(unit)));
    subtotal += lineSub;
    if (l.taxAmountMinor != null) {
      taxTotal += toBig(l.taxAmountMinor);
    }
  }
  const total = subtotal + taxTotal;
  if (total < 0n) throw new Error("Computed total cannot be negative");

  // Retention (0193): vendor bills only.
  const retentionPercent = parsed.retentionPercent ?? 0;
  if (retentionPercent > 0 && parsed.invoiceType !== "payable") {
    throw new Error("Retention applies to vendor bills (payable invoices) only.");
  }
  const retentionMinor = computeRetentionMinor(subtotal, total, retentionPercent);

  // Phase 4 #4 — a vendor bill against a PO: same vendor / project /
  // currency as the PO, and cumulative billing may not exceed the PO
  // without a recorded reason.
  let vendorId = parsed.vendorId ?? null;
  let projectId = parsed.projectId ?? null;
  let matchNote: string | null = null;
  if (parsed.relatedPoId) {
    if (parsed.invoiceType !== "payable") {
      throw new Error("Only payable invoices (vendor bills) can be linked to a purchase order.");
    }
    const snap = await loadPoBillSnapshot(db, organizationId, parsed.relatedPoId);
    if (!snap) throw new Error("Purchase order not found.");
    if (vendorId && snap.vendorId && vendorId !== snap.vendorId) {
      throw new Error(`Vendor does not match PO ${snap.poCode}.`);
    }
    if (parsed.currency !== snap.currency) {
      throw new Error(`Bill currency must match PO ${snap.poCode} (${snap.currency}).`);
    }
    if (projectId && projectId !== snap.projectId) {
      throw new Error(`Project does not match PO ${snap.poCode}.`);
    }
    vendorId = vendorId ?? snap.vendorId;
    projectId = snap.projectId;
    const m = matchBill(snap, subtotal);
    if (m.status === "over_po") {
      const reason = (parsed.overPoReason ?? "").trim();
      if (reason.length < 5) {
        throw new Error(`${describeMatch(m, snap.currency)} Give a reason to save it anyway.`);
      }
      matchNote = `[OVER PO ${snap.poCode}] ${reason}`;
    }
  }

  return await db.transaction(async (tx) => {
    const [inv] = await tx
      .insert(devInvoices)
      .values({
        organizationId,
        invoiceNumber: parsed.invoiceNumber,
        invoiceType: parsed.invoiceType,
        vendorId,
        buyerContactId: parsed.buyerContactId ?? null,
        investorId: parsed.investorId ?? null,
        projectId,
        unitId: parsed.unitId ?? null,
        relatedPoId: parsed.relatedPoId ?? null,
        relatedCommitmentId: parsed.relatedCommitmentId ?? null,
        relatedLandInstallmentId: parsed.relatedLandInstallmentId ?? null,
        relatedPermitId: parsed.relatedPermitId ?? null,
        issueDate: parsed.issueDate,
        dueDate: parsed.dueDate,
        subtotalMinor: subtotal,
        taxTotalMinor: taxTotal,
        totalMinor: total,
        currency: parsed.currency,
        taxTypeId: parsed.taxTypeId ?? null,
        retentionPercent: retentionPercent.toFixed(2),
        retentionMinor,
        retentionDueDate: retentionMinor > 0n ? (parsed.retentionDueDate ?? null) : null,
        paymentTerms: parsed.paymentTerms ?? null,
        notes: parsed.notes ?? null,
        internalNotes:
          [parsed.internalNotes, matchNote].filter(Boolean).join("\n") || null,
        createdBy: me.appUser?.id ?? null,
      })
      .returning({ id: devInvoices.id });

    for (const l of parsed.lines) {
      await tx.insert(devInvoiceLines).values({
        organizationId,
        invoiceId: inv.id,
        lineNumber: l.lineNumber,
        description: l.description,
        quantity: String(l.quantity ?? 1),
        unitOfMeasure: l.unitOfMeasure ?? null,
        unitPriceMinor: toBig(l.unitPriceMinor),
        costCategoryId: l.costCategoryId ?? null,
        unitId: l.unitId ?? null,
        taxTypeId: l.taxTypeId ?? null,
        taxAmountMinor:
          l.taxAmountMinor != null ? toBig(l.taxAmountMinor) : 0n,
        isTaxIncluded: l.isTaxIncluded ?? false,
        notes: l.notes ?? null,
      });
    }

    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "dev_invoice.create",
      entityType: "dev_invoice",
      entityId: inv.id,
      after: {
        invoiceNumber: parsed.invoiceNumber,
        invoiceType: parsed.invoiceType,
        totalMinor: total.toString(),
        currency: parsed.currency,
        relatedPoId: parsed.relatedPoId ?? null,
        overPo: matchNote,
        retentionPercent,
        retentionMinor: retentionMinor.toString(),
      },
    });

    return {
      id: inv.id,
      lineCount: parsed.lines.length,
      totalMinor: total.toString(),
    };
  });
});
}

const recordPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amountMinor: z.union([z.bigint(), z.string(), z.number()]),
  /** Bank account the money leaves (bill) / lands in (receivable). */
  bankAccountId: z.string().uuid(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Required to pay a PO bill that is ahead of delivery / over the PO. */
  overrideReason: z.string().max(500).optional(),
});

/**
 * Pay an invoice. ONE transaction (vendor-bills.payInvoiceInTx): bank
 * movement (dev_transactions + balance), invoice paid/status, and for a PO
 * bill the PO paid amount + budget commitment. Overpayment, dead invoices
 * and un-matched PO bills (without an override reason) are refused.
 */
export async function recordInvoicePayment(
  input: z.input<typeof recordPaymentSchema>,
): Promise<
  | { ok: true; status: "partial_paid" | "paid"; transactionCode: string }
  | { ok: false; error: string }
> {
  return userFacing(async () => {
  const parsed = recordPaymentSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid payment." };
  }
  const me = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  try {
    const out = await db.transaction((tx) =>
      payInvoiceInTx(tx, organizationId, {
        invoiceId: parsed.data.invoiceId,
        amountMinor: toBig(parsed.data.amountMinor),
        bankAccountId: parsed.data.bankAccountId,
        paymentDate: parsed.data.paymentDate,
        overrideReason: parsed.data.overrideReason ?? null,
      }),
    );
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "dev_invoice.payment",
      entityType: "dev_invoice",
      entityId: parsed.data.invoiceId,
      after: {
        status: out.status,
        amountMinor: toBig(parsed.data.amountMinor).toString(),
        amountUsdMinor: out.amountUsdMinor,
        transactionCode: out.transactionCode,
        match: out.match?.status ?? null,
        overrideReason: out.overridden ? parsed.data.overrideReason : null,
      },
    });
    revalidatePath(`/development-os/finance/invoices/${parsed.data.invoiceId}`);
    revalidatePath("/development-os/finance/invoices");
    revalidatePath("/development-os/finance/accounting");
    return { ok: true, status: out.status, transactionCode: out.transactionCode };
  } catch (e) {
    if (e instanceof BillPaymentError || e instanceof Error) {
      return { ok: false, error: errorText(e, "Payment failed.") };
    }
    throw e;
  }
});
}

const releaseRetentionSchema = z.object({
  invoiceId: z.string().uuid(),
  /** Omit to release everything still held. */
  amountMinor: z.union([z.bigint(), z.string(), z.number()]).optional(),
  note: z.string().min(5).max(500),
});

/**
 * Release held retention on a vendor bill. It then becomes payable through
 * the normal "Pay bill" flow (one bank-movement path).
 */
export async function releaseRetention(
  input: z.input<typeof releaseRetentionSchema>,
): Promise<
  | { ok: true; releasedMinor: string; stillHeldMinor: string }
  | { ok: false; error: string }
> {
  return userFacing(async () => {
  const parsed = releaseRetentionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid release." };
  }
  const me = await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  try {
    const out = await db.transaction((tx) =>
      releaseRetentionInTx(tx, organizationId, {
        invoiceId: parsed.data.invoiceId,
        amountMinor: parsed.data.amountMinor != null ? toBig(parsed.data.amountMinor) : null,
        note: parsed.data.note,
        releasedBy: me.appUser?.id ?? null,
      }),
    );
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "dev_invoice.retention_release",
      entityType: "dev_invoice",
      entityId: parsed.data.invoiceId,
      after: {
        releasedMinor: out.releasedMinor.toString(),
        stillHeldMinor: out.stillHeldMinor.toString(),
        currency: out.currency,
        note: parsed.data.note,
      },
    });
    revalidatePath(`/development-os/finance/invoices/${parsed.data.invoiceId}`);
    revalidatePath("/development-os/finance/invoices");
    return {
      ok: true,
      releasedMinor: out.releasedMinor.toString(),
      stillHeldMinor: out.stillHeldMinor.toString(),
    };
  } catch (e) {
    if (e instanceof Error) return { ok: false, error: errorText(e, "Something went wrong.") };
    throw e;
  }
});
}

const voidSchema = z.object({
  invoiceId: z.string().uuid(),
  reason: z.string().min(3).max(500),
});

export async function voidInvoice(
  input: z.input<typeof voidSchema>,
): Promise<{ ok: true }> {
  return userFacing(async () => {
  const parsed = voidSchema.parse(input);
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  await db.transaction(async (tx) => {
  // GL: reverse the bill accrual (and any legacy paid-to-suspense entry).
  const today = new Date().toISOString().slice(0, 10);
  await reverseGlEntry(tx, organizationId, BILL_SOURCE, parsed.invoiceId, today, `bill voided: ${parsed.reason}`);
  await reverseGlEntry(tx, organizationId, UNLINKED_PAID_SOURCE, parsed.invoiceId, today, `bill voided: ${parsed.reason}`);
  await tx
    .update(devInvoices)
    .set({
      status: "voided",
      statusChangedAt: new Date(),
      internalNotes: sql`COALESCE(${devInvoices.internalNotes} || E'\n', '') || ${'[VOID] ' + parsed.reason}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(devInvoices.id, parsed.invoiceId),
        eq(devInvoices.organizationId, organizationId),
      ),
    );
  });
  return { ok: true };
});
}

// =========================================================================
// Read-side queries
// =========================================================================

export async function listInvoices(opts?: {
  invoiceType?: string;
  status?: string;
  vendorId?: string;
  projectId?: string;
  limit?: number;
}) {
  return userFacing(async () => {
  await requireOrgStaff();
  const db = requireDb();
  // TENANCY — always scope to the caller's org; the optional filters only narrow further.
  const organizationId = await requireOrgId();
  const conditions = [eq(devInvoices.organizationId, organizationId)];
  if (opts?.invoiceType) conditions.push(eq(devInvoices.invoiceType, opts.invoiceType));
  if (opts?.status) conditions.push(eq(devInvoices.status, opts.status));
  if (opts?.vendorId) conditions.push(eq(devInvoices.vendorId, opts.vendorId));
  if (opts?.projectId) conditions.push(eq(devInvoices.projectId, opts.projectId));
  const where = and(...conditions);
  return await db
    .select()
    .from(devInvoices)
    .where(where)
    .orderBy(desc(devInvoices.issueDate))
    .limit(opts?.limit ?? 100);
});
}

export async function getInvoice(invoiceId: string) {
  return userFacing(async () => {
  await requireOrgStaff();
  const db = requireDb();
  // TENANCY — scope the detail read to the caller's org so a cross-org id 404s.
  const organizationId = await requireOrgId();
  const [inv] = await db
    .select()
    .from(devInvoices)
    .where(
      and(
        eq(devInvoices.id, invoiceId),
        eq(devInvoices.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!inv) return null;
  const lines = await db
    .select()
    .from(devInvoiceLines)
    .where(eq(devInvoiceLines.invoiceId, invoiceId))
    .orderBy(devInvoiceLines.lineNumber);
  return { invoice: inv, lines };
});
}

function toBig(v: bigint | string | number): bigint {
  if (typeof v === "bigint") return v;
  return BigInt(typeof v === "number" ? Math.trunc(v) : v);
}
