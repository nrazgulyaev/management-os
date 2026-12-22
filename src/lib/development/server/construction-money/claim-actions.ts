"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { devCommitmentsLedger } from "@/lib/db/schema/dev-finance";
import { devSubcontractClaims } from "@/lib/db/schema/construction-money";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { assertRefsInOrg } from "@/lib/development/server/org-ownership";
import { MoneyInputError, parseMajorToMinor } from "@/lib/development/construction-money/cost-control-pure";
import {
  approveClaimInTx,
  createClaimInTx,
  payClaimInTx,
  rejectClaimInTx,
  releaseCommitmentRetentionInTx,
  setCommitmentRetentionPercentInTx,
  submitClaimInTx,
  voidClaimInTx,
  RELEASE_TYPES,
} from "./claims-core";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

/**
 * Server actions for subcontractor claims + retention. Public RPCs: the org
 * comes ONLY from the session, every client-supplied id is re-checked against
 * it (inside the *InTx helpers, which scope every read/write by org), and
 * results are { ok } objects so the UI shows the real reason.
 */

type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimal = z.string().min(1).max(40);

function fail(e: unknown): { ok: false; error: string } {
  return { ok: false, error: errorText(e, "Something went wrong.") };
}

function revalidate(commitmentId: string) {
  revalidatePath(`/development-os/finance/commitments/${commitmentId}`);
  revalidatePath("/development-os/finance/invoices");
}

async function commitmentCurrency(organizationId: string, commitmentId: string): Promise<string> {
  const db = requireDb();
  const [c] = await db
    .select({ currency: devCommitmentsLedger.amountCurrency })
    .from(devCommitmentsLedger)
    .where(and(eq(devCommitmentsLedger.id, commitmentId), eq(devCommitmentsLedger.organizationId, organizationId)))
    .limit(1);
  if (!c) throw new Error("Commitment not found.");
  return c.currency;
}

async function claimCommitmentId(organizationId: string, claimId: string): Promise<string> {
  const db = requireDb();
  const [c] = await db
    .select({ commitmentId: devSubcontractClaims.commitmentId })
    .from(devSubcontractClaims)
    .where(and(eq(devSubcontractClaims.id, claimId), eq(devSubcontractClaims.organizationId, organizationId)))
    .limit(1);
  if (!c) throw new Error("Claim not found.");
  return c.commitmentId;
}

const createSchema = z.object({
  commitmentId: z.string().uuid(),
  periodStart: date.nullable().optional(),
  periodEnd: date.nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  mode: z.enum(["amount", "percent_to_date"]),
  /** Decimal string in the commitment currency, e.g. "12500.50". */
  amount: decimal.optional(),
  /** Cumulative % complete to date, e.g. "45". */
  percentToDate: z.string().max(10).optional(),
  retentionPercent: z.string().max(10).nullable().optional(),
  vendorId: z.string().uuid().nullable().optional(),
});

export async function createSubcontractClaim(
  input: z.input<typeof createSchema>,
): Promise<Result<{ claimId: string; claimNumber: number }>> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const p = createSchema.parse(input);
    const db = requireDb();
    await assertRefsInOrg(db, organizationId, { commitmentLedgerId: p.commitmentId, vendorId: p.vendorId ?? null });
    const currency = await commitmentCurrency(organizationId, p.commitmentId);
    const amountMinor = p.mode === "amount" ? parseMajorToMinor(p.amount ?? "", currency) : undefined;
    const out = await db.transaction((tx) =>
      createClaimInTx(tx, organizationId, me.appUser?.id ?? null, {
        commitmentId: p.commitmentId,
        periodStart: p.periodStart ?? null,
        periodEnd: p.periodEnd ?? null,
        description: p.description ?? null,
        mode: p.mode,
        amountMinor,
        percentToDate: p.percentToDate,
        retentionPercent: p.retentionPercent ?? null,
        vendorId: p.vendorId ?? null,
      }),
    );
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "subcontract_claim.create",
      entityType: "subcontract_claim",
      entityId: out.id,
      metadata: {
        commitmentId: p.commitmentId,
        claimNumber: out.claimNumber,
        grossMinor: out.computation.grossMinor.toString(),
        retentionMinor: out.computation.retentionMinor.toString(),
        currency: out.currency,
      },
    });
    revalidate(p.commitmentId);
    return { ok: true, claimId: out.id, claimNumber: out.claimNumber };
  } catch (e) {
    if (e instanceof MoneyInputError) return { ok: false, error: e.message };
    return fail(e);
  }
});
}

const claimIdSchema = z.object({ claimId: z.string().uuid() });

async function transition(
  claimId: string,
  action: string,
  run: (organizationId: string, actor: string | null) => Promise<unknown>,
): Promise<Result> {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const commitmentId = await claimCommitmentId(organizationId, claimId);
    await run(organizationId, me.appUser?.id ?? null);
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action,
      entityType: "subcontract_claim",
      entityId: claimId,
      metadata: { commitmentId },
    });
    revalidate(commitmentId);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function submitSubcontractClaim(input: z.input<typeof claimIdSchema>): Promise<Result> {
  return userFacing(async () => {
  const { claimId } = claimIdSchema.parse(input);
  return transition(claimId, "subcontract_claim.submit", (org) => requireDb().transaction((tx) => submitClaimInTx(tx, org, claimId)));
});
}

export async function approveSubcontractClaim(input: z.input<typeof claimIdSchema>): Promise<Result> {
  return userFacing(async () => {
  const { claimId } = claimIdSchema.parse(input);
  return transition(claimId, "subcontract_claim.approve", (org, actor) =>
    requireDb().transaction((tx) => approveClaimInTx(tx, org, actor, claimId)),
  );
});
}

export async function rejectSubcontractClaim(input: { claimId: string; reason: string }): Promise<Result> {
  return userFacing(async () => {
  const p = z.object({ claimId: z.string().uuid(), reason: z.string().min(3, "Give a reason (at least 3 characters).").max(500) }).parse(input);
  return transition(p.claimId, "subcontract_claim.reject", (org) =>
    requireDb().transaction((tx) => rejectClaimInTx(tx, org, p.claimId, p.reason)),
  );
});
}

export async function voidSubcontractClaim(input: z.input<typeof claimIdSchema>): Promise<Result> {
  return userFacing(async () => {
  const { claimId } = claimIdSchema.parse(input);
  return transition(claimId, "subcontract_claim.void", (org) => requireDb().transaction((tx) => voidClaimInTx(tx, org, claimId)));
});
}

const paySchema = z.object({
  claimId: z.string().uuid(),
  bankAccountId: z.string().uuid(),
  paymentDate: date,
  /** Decimal string; omit to pay everything payable now. */
  amount: decimal.optional(),
});

/** Pay a claim via the existing invoice payment path (bank movement + GL + budget actual). */
export async function paySubcontractClaim(
  input: z.input<typeof paySchema>,
): Promise<Result<{ transactionCode: string }>> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const p = paySchema.parse(input);
    const db = requireDb();
    const commitmentId = await claimCommitmentId(organizationId, p.claimId);
    const currency = await commitmentCurrency(organizationId, commitmentId);
    const amountMinor = p.amount ? parseMajorToMinor(p.amount, currency) : null;
    const out = await db.transaction((tx) =>
      payClaimInTx(tx, organizationId, {
        claimId: p.claimId,
        amountMinor,
        bankAccountId: p.bankAccountId,
        paymentDate: p.paymentDate,
      }),
    );
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "subcontract_claim.pay",
      entityType: "subcontract_claim",
      entityId: p.claimId,
      metadata: { transactionCode: out.transactionCode, amountUsdMinor: out.amountUsdMinor, status: out.status },
    });
    revalidate(commitmentId);
    return { ok: true, transactionCode: out.transactionCode };
  } catch (e) {
    if (e instanceof MoneyInputError) return { ok: false, error: e.message };
    return fail(e);
  }
});
}

const releaseSchema = z.object({
  commitmentId: z.string().uuid(),
  /** Decimal string; omit to release everything held. */
  amount: decimal.optional(),
  releaseType: z.enum(RELEASE_TYPES),
  note: z.string().min(5, "Say why the retention is being released (at least 5 characters).").max(500),
});

export async function releaseCommitmentRetention(
  input: z.input<typeof releaseSchema>,
): Promise<Result<{ releasedMinor: string; stillHeldMinor: string }>> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const p = releaseSchema.parse(input);
    const db = requireDb();
    await assertRefsInOrg(db, organizationId, { commitmentLedgerId: p.commitmentId });
    const currency = await commitmentCurrency(organizationId, p.commitmentId);
    const amountMinor = p.amount ? parseMajorToMinor(p.amount, currency) : null;
    const out = await db.transaction((tx) =>
      releaseCommitmentRetentionInTx(tx, organizationId, {
        commitmentId: p.commitmentId,
        amountMinor,
        releaseType: p.releaseType,
        note: p.note,
        releasedBy: me.appUser?.id ?? null,
      }),
    );
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "subcontract_retention.release",
      entityType: "dev_commitment_ledger",
      entityId: p.commitmentId,
      metadata: { releaseType: p.releaseType, releasedMinor: out.releasedMinor.toString(), stillHeldMinor: out.stillHeldMinor.toString(), note: p.note },
    });
    revalidate(p.commitmentId);
    return { ok: true, releasedMinor: out.releasedMinor.toString(), stillHeldMinor: out.stillHeldMinor.toString() };
  } catch (e) {
    if (e instanceof MoneyInputError) return { ok: false, error: e.message };
    return fail(e);
  }
});
}

export async function setCommitmentRetentionPercent(input: {
  commitmentId: string;
  percent: string;
}): Promise<Result> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const p = z.object({ commitmentId: z.string().uuid(), percent: z.string().max(10) }).parse(input);
    await requireDb().transaction((tx) => setCommitmentRetentionPercentInTx(tx, organizationId, p.commitmentId, p.percent));
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: "dev_commitment_ledger.retention_percent",
      entityType: "dev_commitment_ledger",
      entityId: p.commitmentId,
      metadata: { percent: p.percent },
    });
    revalidate(p.commitmentId);
    return { ok: true };
  } catch (e) {
    if (e instanceof MoneyInputError) return { ok: false, error: e.message };
    return fail(e);
  }
});
}
