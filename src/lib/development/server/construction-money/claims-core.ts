import "server-only";

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { devCommitmentsLedger } from "@/lib/db/schema/dev-finance";
import { devInvoices, devInvoiceLines } from "@/lib/db/schema/invoices";
import { vendors } from "@/lib/db/schema/site-operations";
import {
  devRetentionReleases,
  devSubcontractClaims,
} from "@/lib/db/schema/construction-money";
import {
  allocateRelease,
  claimCapError,
  computeClaim,
  heldOf,
  MoneyInputError,
  parseRetentionPercent,
  toUsdMinor,
  type ClaimComputation,
} from "@/lib/development/construction-money/cost-control-pure";
import {
  payInvoiceInTx,
  releaseRetentionInTx as releaseInvoiceRetentionInTx,
} from "@/lib/development/server/invoices/vendor-bills";
import { payableNowMinor } from "@/lib/development/server/invoices/retention-pure";
import { SUPPORTED_CURRENCIES } from "@/lib/development/constants/investor-constants";

/**
 * Subcontractor progress claims against a dev_commitments_ledger commitment.
 *
 *   draft -> submitted -> approved -> (paid, derived)   | rejected | void
 *
 * Approval creates ONE payable dev_invoice (total = gross claim, retention
 * held on it). PAYMENT goes through the existing invoice path
 * (payInvoiceInTx -> dev_transactions + bank balance + GL); retention RELEASE
 * goes through the existing per-invoice release (releaseRetentionInTx) and
 * becomes payable on that invoice. There is no parallel payments table.
 * Every function takes the org from its caller (derived server-side) and
 * scopes every read/write by it.
 */

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export class ClaimError extends Error {}

const LIVE_STATUSES = ["draft", "submitted", "approved"] as const;

async function lockCommitment(tx: Tx, organizationId: string, commitmentId: string) {
  const [c] = await tx
    .select()
    .from(devCommitmentsLedger)
    .where(and(eq(devCommitmentsLedger.id, commitmentId), eq(devCommitmentsLedger.organizationId, organizationId)))
    .for("update")
    .limit(1);
  if (!c) throw new ClaimError("Commitment not found.");
  return c;
}

async function liveClaimedMinor(tx: Tx, organizationId: string, commitmentId: string, excludeClaimId?: string): Promise<bigint> {
  const conds = [
    eq(devSubcontractClaims.commitmentId, commitmentId),
    eq(devSubcontractClaims.organizationId, organizationId),
    inArray(devSubcontractClaims.status, [...LIVE_STATUSES]),
  ];
  const [r] = await tx
    .select({ s: sql<string>`coalesce(sum(${devSubcontractClaims.claimAmountMinor}), 0)::text` })
    .from(devSubcontractClaims)
    .where(excludeClaimId ? and(...conds, sql`${devSubcontractClaims.id} <> ${excludeClaimId}`) : and(...conds));
  return BigInt(r?.s ?? "0");
}

export interface CreateClaimInput {
  commitmentId: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  description?: string | null;
  mode: "amount" | "percent_to_date";
  amountMinor?: bigint;
  percentToDate?: string;
  /** Overrides the commitment's default retention % for this claim. */
  retentionPercent?: string | null;
  vendorId?: string | null;
}

export async function createClaimInTx(
  tx: Tx,
  organizationId: string,
  actorUserId: string | null,
  input: CreateClaimInput,
): Promise<{ id: string; claimNumber: number; computation: ClaimComputation; currency: string }> {
  const c = await lockCommitment(tx, organizationId, input.commitmentId);
  if (c.status !== "open" && c.status !== "partially_paid") {
    throw new ClaimError(`Claims can only be raised on an open commitment (this one is ${c.status}).`);
  }
  if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(c.amountCurrency)) {
    throw new ClaimError(`Unsupported commitment currency ${c.amountCurrency}.`);
  }
  if (input.vendorId) {
    const [v] = await tx
      .select({ id: vendors.id })
      .from(vendors)
      .where(and(eq(vendors.id, input.vendorId), eq(vendors.organizationId, organizationId)))
      .limit(1);
    if (!v) throw new ClaimError("Vendor not found.");
  }
  const claimedBefore = await liveClaimedMinor(tx, organizationId, c.id);
  const retentionBps =
    input.retentionPercent != null && input.retentionPercent !== ""
      ? parseRetentionPercent(input.retentionPercent)
      : parseRetentionPercent(String(c.retentionPercent));
  let comp: ClaimComputation;
  try {
    comp = computeClaim({
      contractValueMinor: c.amountOriginalMinor,
      claimedBeforeMinor: claimedBefore,
      mode: input.mode,
      amountMinor: input.amountMinor,
      percentToDate: input.percentToDate,
      retentionBps,
    });
  } catch (e) {
    if (e instanceof MoneyInputError) throw new ClaimError(e.message);
    throw e;
  }
  const capErr = claimCapError(comp, c.amountOriginalMinor, c.amountCurrency);
  if (capErr) throw new ClaimError(capErr);

  const [{ n }] = await tx
    .select({ n: sql<number>`coalesce(max(${devSubcontractClaims.claimNumber}), 0)::int` })
    .from(devSubcontractClaims)
    .where(and(eq(devSubcontractClaims.commitmentId, c.id), eq(devSubcontractClaims.organizationId, organizationId)));
  const claimNumber = Number(n) + 1;

  const [row] = await tx
    .insert(devSubcontractClaims)
    .values({
      organizationId,
      projectId: c.projectId,
      commitmentId: c.id,
      claimNumber,
      vendorId: input.vendorId ?? null,
      periodStart: input.periodStart || null,
      periodEnd: input.periodEnd || null,
      description: input.description?.trim() || null,
      currency: c.amountCurrency,
      claimAmountMinor: comp.grossMinor,
      cumulativeClaimedMinor: comp.cumulativeClaimedMinor,
      contractValueMinor: c.amountOriginalMinor,
      percentCompleteBps: Number(comp.percentCompleteBps),
      retentionPercent: (Number(retentionBps) / 100).toFixed(2),
      retentionMinor: comp.retentionMinor,
      netPayableMinor: comp.netPayableMinor,
      claimAmountUsdMinor: toUsdMinor(comp.grossMinor, c.amountCurrency, String(c.fxRateAtCommit)),
      fxRateAtCommit: String(c.fxRateAtCommit),
      status: "draft",
      createdBy: actorUserId,
    })
    .returning({ id: devSubcontractClaims.id });
  return { id: row.id, claimNumber, computation: comp, currency: c.amountCurrency };
}

async function lockClaim(tx: Tx, organizationId: string, claimId: string) {
  const [cl] = await tx
    .select()
    .from(devSubcontractClaims)
    .where(and(eq(devSubcontractClaims.id, claimId), eq(devSubcontractClaims.organizationId, organizationId)))
    .for("update")
    .limit(1);
  if (!cl) throw new ClaimError("Claim not found.");
  return cl;
}

export async function submitClaimInTx(tx: Tx, organizationId: string, claimId: string): Promise<void> {
  const cl = await lockClaim(tx, organizationId, claimId);
  if (cl.status !== "draft") throw new ClaimError(`Only a draft claim can be submitted (this one is ${cl.status}).`);
  await tx
    .update(devSubcontractClaims)
    .set({ status: "submitted", submittedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(devSubcontractClaims.id, cl.id), eq(devSubcontractClaims.organizationId, organizationId)));
}

export async function rejectClaimInTx(tx: Tx, organizationId: string, claimId: string, reason: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 3) throw new ClaimError("Give a reason for rejecting the claim.");
  const cl = await lockClaim(tx, organizationId, claimId);
  if (cl.status !== "submitted") throw new ClaimError(`Only a submitted claim can be rejected (this one is ${cl.status}).`);
  await tx
    .update(devSubcontractClaims)
    .set({ status: "rejected", rejectionReason: why, updatedAt: new Date() })
    .where(and(eq(devSubcontractClaims.id, cl.id), eq(devSubcontractClaims.organizationId, organizationId)));
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Approve: re-checks the cumulative cap under the commitment lock, then creates the payable invoice. */
export async function approveClaimInTx(
  tx: Tx,
  organizationId: string,
  actorUserId: string | null,
  claimId: string,
): Promise<{ invoiceId: string; invoiceNumber: string }> {
  const cl = await lockClaim(tx, organizationId, claimId);
  if (cl.status !== "submitted") throw new ClaimError(`Only a submitted claim can be approved (this one is ${cl.status}).`);
  const c = await lockCommitment(tx, organizationId, cl.commitmentId);
  if (c.status === "cancelled") throw new ClaimError("The commitment is cancelled.");
  const others = await liveClaimedMinor(tx, organizationId, c.id, cl.id);
  if (others + cl.claimAmountMinor > c.amountOriginalMinor) {
    throw new ClaimError(
      "Approving would take cumulative claims above the commitment value (it was reduced or other claims were added since this one was raised).",
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const invoiceNumber = `${c.commitmentCode}-C${cl.claimNumber}`;
  const [inv] = await tx
    .insert(devInvoices)
    .values({
      organizationId,
      invoiceNumber,
      invoiceType: "payable",
      vendorId: cl.vendorId,
      projectId: cl.projectId,
      unitId: c.unitId,
      issueDate: today,
      dueDate: addDays(today, 30),
      subtotalMinor: cl.claimAmountMinor,
      taxTotalMinor: 0n,
      totalMinor: cl.claimAmountMinor,
      currency: cl.currency,
      status: "issued",
      retentionPercent: String(cl.retentionPercent),
      retentionMinor: cl.retentionMinor,
      notes: `Progress claim #${cl.claimNumber} on ${c.commitmentCode}${cl.description ? ` - ${cl.description}` : ""}`,
      createdBy: actorUserId,
    })
    .returning({ id: devInvoices.id });
  await tx.insert(devInvoiceLines).values({
    organizationId,
    invoiceId: inv.id,
    lineNumber: 1,
    description: `Progress claim #${cl.claimNumber} (${(Number(cl.percentCompleteBps) / 100).toFixed(2)}% complete to date)`,
    quantity: "1",
    unitPriceMinor: cl.claimAmountMinor,
    costCategoryId: c.categoryId,
    unitId: c.unitId,
  });
  await tx
    .update(devSubcontractClaims)
    .set({ status: "approved", invoiceId: inv.id, approvedAt: new Date(), approvedBy: actorUserId, updatedAt: new Date() })
    .where(and(eq(devSubcontractClaims.id, cl.id), eq(devSubcontractClaims.organizationId, organizationId)));
  return { invoiceId: inv.id, invoiceNumber };
}

export async function voidClaimInTx(tx: Tx, organizationId: string, claimId: string): Promise<void> {
  const cl = await lockClaim(tx, organizationId, claimId);
  if (cl.status === "void" || cl.status === "rejected") throw new ClaimError(`The claim is already ${cl.status}.`);
  if (cl.status === "approved" && cl.invoiceId) {
    const [inv] = await tx
      .select()
      .from(devInvoices)
      .where(and(eq(devInvoices.id, cl.invoiceId), eq(devInvoices.organizationId, organizationId)))
      .for("update")
      .limit(1);
    if (inv && (inv.paidMinor > 0n || inv.retentionReleasedMinor > 0n)) {
      throw new ClaimError("A claim with payments or released retention cannot be voided.");
    }
    if (inv) {
      await tx
        .update(devInvoices)
        .set({ status: "voided", statusChangedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(devInvoices.id, inv.id), eq(devInvoices.organizationId, organizationId)));
    }
  }
  await tx
    .update(devSubcontractClaims)
    .set({ status: "void", updatedAt: new Date() })
    .where(and(eq(devSubcontractClaims.id, cl.id), eq(devSubcontractClaims.organizationId, organizationId)));
}

export interface PayClaimInput {
  claimId: string;
  /** Omit to pay everything payable right now (net + released retention - paid). */
  amountMinor?: bigint | null;
  bankAccountId: string;
  paymentDate: string;
}

/** Pay an approved claim through the EXISTING invoice payment path. */
export async function payClaimInTx(tx: Tx, organizationId: string, input: PayClaimInput) {
  const cl = await lockClaim(tx, organizationId, input.claimId);
  if (cl.status !== "approved" || !cl.invoiceId) throw new ClaimError("Only an approved claim can be paid.");
  const [inv] = await tx
    .select()
    .from(devInvoices)
    .where(and(eq(devInvoices.id, cl.invoiceId), eq(devInvoices.organizationId, organizationId)))
    .limit(1);
  if (!inv) throw new ClaimError("The claim's invoice was not found.");
  const payable = payableNowMinor({
    totalMinor: inv.totalMinor,
    paidMinor: inv.paidMinor,
    retentionMinor: inv.retentionMinor,
    retentionReleasedMinor: inv.retentionReleasedMinor,
  });
  const amount = input.amountMinor ?? payable;
  if (amount <= 0n) throw new ClaimError("Nothing is payable right now (retention is held until released).");
  return payInvoiceInTx(tx, organizationId, {
    invoiceId: inv.id,
    amountMinor: amount,
    bankAccountId: input.bankAccountId,
    paymentDate: input.paymentDate,
  });
}

export const RELEASE_TYPES = ["practical_completion", "end_of_defects", "partial", "other"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export interface ReleaseCommitmentRetentionInput {
  commitmentId: string;
  /** null = release everything still held. */
  amountMinor: bigint | null;
  releaseType: ReleaseType;
  note: string;
  releasedBy: string | null;
}

/**
 * Release retention on a commitment. The amount is spread across the
 * commitment's approved claims oldest-first, each via the existing per-invoice
 * release, so it shows up as payable on those invoices.
 */
export async function releaseCommitmentRetentionInTx(
  tx: Tx,
  organizationId: string,
  input: ReleaseCommitmentRetentionInput,
): Promise<{ releasedMinor: bigint; stillHeldMinor: bigint; currency: string; payableInvoiceIds: string[] }> {
  const c = await lockCommitment(tx, organizationId, input.commitmentId);
  const rows = await tx
    .select({
      claimId: devSubcontractClaims.id,
      claimNumber: devSubcontractClaims.claimNumber,
      invoiceId: devInvoices.id,
      retentionMinor: devInvoices.retentionMinor,
      releasedMinor: devInvoices.retentionReleasedMinor,
    })
    .from(devSubcontractClaims)
    .innerJoin(
      devInvoices,
      and(eq(devInvoices.id, devSubcontractClaims.invoiceId), eq(devInvoices.organizationId, organizationId)),
    )
    .where(
      and(
        eq(devSubcontractClaims.commitmentId, c.id),
        eq(devSubcontractClaims.organizationId, organizationId),
        eq(devSubcontractClaims.status, "approved"),
      ),
    )
    .orderBy(asc(devSubcontractClaims.claimNumber));
  const held = rows.map((r) => ({ id: r.invoiceId, heldMinor: heldOf(r.retentionMinor, r.releasedMinor) }));
  const totalHeld = held.reduce((s, h) => s + h.heldMinor, 0n);
  if (totalHeld <= 0n) throw new ClaimError("No retention is held on this commitment.");
  const amount = input.amountMinor ?? totalHeld;
  let allocations;
  try {
    allocations = allocateRelease(amount, held);
  } catch (e) {
    if (e instanceof MoneyInputError) throw new ClaimError(e.message);
    throw e;
  }
  const note = `[${input.releaseType.replace(/_/g, " ")}] ${input.note.trim()}`;
  for (const a of allocations) {
    await releaseInvoiceRetentionInTx(tx, organizationId, {
      invoiceId: a.id,
      amountMinor: a.amountMinor,
      note,
      releasedBy: input.releasedBy,
    });
  }
  await tx.insert(devRetentionReleases).values({
    organizationId,
    commitmentId: c.id,
    releaseType: input.releaseType,
    amountMinor: amount,
    currency: c.amountCurrency,
    note: input.note.trim(),
    allocations: allocations.map((a) => ({
      invoiceId: a.id,
      claimId: rows.find((r) => r.invoiceId === a.id)?.claimId ?? null,
      amountMinor: a.amountMinor.toString(),
    })),
    releasedBy: input.releasedBy,
  });
  return {
    releasedMinor: amount,
    stillHeldMinor: totalHeld - amount,
    currency: c.amountCurrency,
    payableInvoiceIds: allocations.map((a) => a.id),
  };
}

export async function setCommitmentRetentionPercentInTx(
  tx: Tx,
  organizationId: string,
  commitmentId: string,
  percent: string,
): Promise<void> {
  const bps = parseRetentionPercent(percent);
  const c = await lockCommitment(tx, organizationId, commitmentId);
  await tx
    .update(devCommitmentsLedger)
    .set({ retentionPercent: (Number(bps) / 100).toFixed(2), updatedAt: new Date() })
    .where(and(eq(devCommitmentsLedger.id, c.id), eq(devCommitmentsLedger.organizationId, organizationId)));
}

