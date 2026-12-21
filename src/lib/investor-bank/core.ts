import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import {
  investorBankAccountRequests,
  investorClassifications,
} from "@/lib/db/schema/investor-bank-classification";
import { recordAuditEvent } from "@/features/audit/services";
import { encryptForStorage, decryptFromStorage } from "@/features/security-baseline/crypto";
import {
  canDecide,
  isSelfApproval,
  last4,
  maskAccount,
  pickCoolingOff,
  pickUsableAccount,
  usableFromAfterApproval,
  validateBankAccountInput,
  validateClassification,
  type ClassificationInput,
} from "./pure";
import { notifyBankRequestEvent } from "./notify";

type Db = ReturnType<typeof requireDb>;
export type BankCoreResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface BankActor {
  appUserId: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface BankRequestView {
  id: string;
  status: string;
  holderName: string;
  bankName: string;
  accountMasked: string;
  swiftCode: string | null;
  currency: string;
  country: string;
  submittedAt: Date;
  decidedAt: Date | null;
  decisionNote: string | null;
  usableFrom: Date | null;
  submittedByAppUserId: string | null;
}

const viewCols = {
  id: investorBankAccountRequests.id,
  status: investorBankAccountRequests.status,
  holderName: investorBankAccountRequests.holderName,
  bankName: investorBankAccountRequests.bankName,
  last4: investorBankAccountRequests.accountLast4,
  swiftCode: investorBankAccountRequests.swiftCode,
  currency: investorBankAccountRequests.currency,
  country: investorBankAccountRequests.country,
  submittedAt: investorBankAccountRequests.submittedAt,
  decidedAt: investorBankAccountRequests.decidedAt,
  decisionNote: investorBankAccountRequests.decisionNote,
  usableFrom: investorBankAccountRequests.usableFrom,
  submittedByAppUserId: investorBankAccountRequests.submittedByAppUserId,
};

function toView(r: { last4: string } & Omit<BankRequestView, "accountMasked">): BankRequestView {
  const { last4: l4, ...rest } = r;
  return { ...rest, accountMasked: maskAccount(l4) };
}

/** Audit metadata — masked account only, never the number or the ciphertext. */
function auditMeta(r: { holderName: string; bankName: string; last4: string; currency: string; country: string }) {
  return { holderName: r.holderName, bankName: r.bankName, account: maskAccount(r.last4), currency: r.currency, country: r.country };
}

async function loadInvestorInOrg(db: Db, organizationId: string, investorId: string) {
  const [inv] = await db
    .select({ id: investors.id, legalName: investors.legalName, investorCode: investors.investorCode, contactEmail: investors.contactEmail })
    .from(investors)
    .where(and(eq(investors.id, investorId), eq(investors.organizationId, organizationId)))
    .limit(1);
  return inv ?? null;
}

// ---------------------------------------------------------------------------
// Investor side
// ---------------------------------------------------------------------------

export async function submitBankRequestCore(
  db: Db,
  input: { organizationId: string; investorId: string; actor: BankActor; fields: Record<string, unknown> },
): Promise<BankCoreResult<{ requestId: string }>> {
  const v = validateBankAccountInput(input.fields);
  if (!v.ok) return v;
  const inv = await loadInvestorInOrg(db, input.organizationId, input.investorId);
  if (!inv) return { ok: false, error: "Investor not found." };
  const enc = encryptForStorage(v.value.accountNumber).ciphertext;
  let requestId: string;
  try {
    requestId = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(investorBankAccountRequests)
        .values({
          organizationId: input.organizationId,
          investorId: input.investorId,
          holderName: v.value.holderName,
          bankName: v.value.bankName,
          accountNumberEnc: enc,
          accountLast4: last4(v.value.accountNumber),
          swiftCode: v.value.swiftCode,
          currency: v.value.currency,
          country: v.value.country,
          submittedByAppUserId: input.actor.appUserId,
        })
        .returning({ id: investorBankAccountRequests.id });
      await recordAuditEvent(
        {
          actorUserId: input.actor.appUserId,
          organizationId: input.organizationId,
          action: "investor.bank_account_requested",
          entityType: "investor",
          entityId: input.investorId,
          metadata: { requestId: row.id, ...auditMeta({ ...v.value, last4: last4(v.value.accountNumber) }) },
          ipAddress: input.actor.ipAddress ?? null,
          userAgent: input.actor.userAgent ?? null,
        },
        { tx },
      );
      return row.id;
    });
  } catch (e) {
    const err = e as { message?: string; code?: string; cause?: { code?: string; message?: string } };
    if (
      err.code === "23505" ||
      err.cause?.code === "23505" ||
      /investor_bank_req_one_pending|duplicate key/i.test(`${err.message ?? ""} ${err.cause?.message ?? ""}`)
    ) {
      return { ok: false, error: "You already have a pending payout-account request. Cancel it first to submit a new one." };
    }
    throw e;
  }
  await notifyBankRequestEvent({ organizationId: input.organizationId, investorId: input.investorId, requestId, event: "submitted" });
  return { ok: true, requestId };
}

export async function cancelBankRequestCore(
  db: Db,
  input: { organizationId: string; investorId: string; requestId: string; actor: BankActor },
): Promise<BankCoreResult> {
  return db.transaction(async (tx): Promise<BankCoreResult> => {
    const [r] = await tx
      .update(investorBankAccountRequests)
      .set({ status: "cancelled", decidedAt: new Date() })
      .where(
        and(
          eq(investorBankAccountRequests.id, input.requestId),
          eq(investorBankAccountRequests.organizationId, input.organizationId),
          eq(investorBankAccountRequests.investorId, input.investorId),
          eq(investorBankAccountRequests.status, "pending"),
        ),
      )
      .returning({ id: investorBankAccountRequests.id, last4: investorBankAccountRequests.accountLast4 });
    if (!r) return { ok: false, error: "No pending request found." };
    await recordAuditEvent(
      {
        actorUserId: input.actor.appUserId,
        organizationId: input.organizationId,
        action: "investor.bank_account_request_cancelled",
        entityType: "investor",
        entityId: input.investorId,
        metadata: { requestId: r.id, account: maskAccount(r.last4) },
        ipAddress: input.actor.ipAddress ?? null,
        userAgent: input.actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true };
  });
}

export async function listBankRequests(
  db: Db,
  organizationId: string,
  investorId: string,
): Promise<BankRequestView[]> {
  const rows = await db
    .select(viewCols)
    .from(investorBankAccountRequests)
    .where(and(eq(investorBankAccountRequests.organizationId, organizationId), eq(investorBankAccountRequests.investorId, investorId)))
    .orderBy(desc(investorBankAccountRequests.submittedAt))
    .limit(50);
  return rows.map(toView);
}

/** Masked summary for UIs: the usable account, any approved-but-cooling one, and any pending one. */
export async function getPayoutAccountSummary(
  db: Db,
  organizationId: string,
  investorId: string,
  now: Date = new Date(),
): Promise<{ active: BankRequestView | null; coolingOff: BankRequestView | null; pending: BankRequestView | null }> {
  const rows = await listBankRequests(db, organizationId, investorId);
  return {
    active: pickUsableAccount(rows, now),
    coolingOff: pickCoolingOff(rows, now),
    pending: rows.find((r) => r.status === "pending") ?? null,
  };
}

/**
 * THE single read path for payout code. Returns ONLY an approved account whose
 * cooling-off has elapsed (decrypted number included — callers must never log
 * it). No usable account -> { ok:false } with a reason.
 */
export async function getUsablePayoutAccount(
  db: Db,
  organizationId: string,
  investorId: string,
  now: Date = new Date(),
): Promise<
  BankCoreResult<{
    requestId: string;
    holderName: string;
    bankName: string;
    accountNumber: string;
    swiftCode: string | null;
    currency: string;
    country: string;
  }>
> {
  const rows = await db
    .select({ ...viewCols, enc: investorBankAccountRequests.accountNumberEnc })
    .from(investorBankAccountRequests)
    .where(
      and(
        eq(investorBankAccountRequests.organizationId, organizationId),
        eq(investorBankAccountRequests.investorId, investorId),
        eq(investorBankAccountRequests.status, "approved"),
      ),
    );
  const best = pickUsableAccount(rows, now);
  if (!best) {
    const cooling = pickCoolingOff(rows, now);
    return {
      ok: false,
      error: cooling
        ? "The approved payout account is still in its cooling-off period."
        : "No approved payout account on file for this investor.",
    };
  }
  return {
    ok: true,
    requestId: best.id,
    holderName: best.holderName,
    bankName: best.bankName,
    accountNumber: decryptFromStorage(best.enc),
    swiftCode: best.swiftCode,
    currency: best.currency,
    country: best.country,
  };
}

// ---------------------------------------------------------------------------
// GP side
// ---------------------------------------------------------------------------

export async function decideBankRequestCore(
  db: Db,
  input: {
    organizationId: string;
    requestId: string;
    decision: "approve" | "reject";
    note?: string | null;
    actor: BankActor;
    now?: Date;
  },
): Promise<BankCoreResult> {
  const note = (input.note ?? "").trim();
  if (input.decision === "reject" && note.length < 3) {
    return { ok: false, error: "A rejection reason is required (min 3 characters)." };
  }
  const now = input.now ?? new Date();
  const res = await db.transaction(async (tx): Promise<BankCoreResult<{ investorId?: string }>> => {
    const [req] = await tx
      .select({ ...viewCols, investorId: investorBankAccountRequests.investorId })
      .from(investorBankAccountRequests)
      .where(
        and(
          eq(investorBankAccountRequests.id, input.requestId),
          eq(investorBankAccountRequests.organizationId, input.organizationId),
        ),
      )
      .limit(1);
    if (!req) return { ok: false, error: "Request not found in your organization." };
    if (!canDecide(req.status)) return { ok: false, error: "This request has already been decided." };
    if (isSelfApproval(req.submittedByAppUserId, input.actor.appUserId)) {
      return { ok: false, error: "You cannot decide a request you submitted yourself." };
    }
    if (!input.actor.appUserId) return { ok: false, error: "An identified approver is required." };
    const approved = input.decision === "approve";
    const [upd] = await tx
      .update(investorBankAccountRequests)
      .set({
        status: approved ? "approved" : "rejected",
        decidedByAppUserId: input.actor.appUserId,
        decidedAt: now,
        decisionNote: note || null,
        usableFrom: approved ? usableFromAfterApproval(now) : null,
      })
      .where(
        and(
          eq(investorBankAccountRequests.id, req.id),
          eq(investorBankAccountRequests.organizationId, input.organizationId),
          eq(investorBankAccountRequests.status, "pending"),
        ),
      )
      .returning({ id: investorBankAccountRequests.id });
    if (!upd) return { ok: false, error: "This request was just decided by someone else." };
    await recordAuditEvent(
      {
        actorUserId: input.actor.appUserId,
        organizationId: input.organizationId,
        action: approved ? "investor.bank_account_approved" : "investor.bank_account_rejected",
        entityType: "investor",
        entityId: req.investorId,
        before: { status: "pending" },
        after: { status: approved ? "approved" : "rejected" },
        metadata: {
          requestId: req.id,
          ...auditMeta({ ...req, last4: req.last4 }),
          note: note || null,
          usableFrom: approved ? usableFromAfterApproval(now).toISOString() : null,
        },
        ipAddress: input.actor.ipAddress ?? null,
        userAgent: input.actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true, investorId: req.investorId };
  });
  if (!res.ok) return res;
  await notifyBankRequestEvent({
    organizationId: input.organizationId,
    investorId: res.investorId!,
    requestId: input.requestId,
    event: input.decision === "approve" ? "approved" : "rejected",
  });
  return { ok: true };
}

/** All pending requests in the org (Dev OS inbox), masked. */
export async function listPendingBankRequests(db: Db, organizationId: string) {
  const rows = await db
    .select({ ...viewCols, investorId: investorBankAccountRequests.investorId, investorCode: investors.investorCode, investorName: investors.legalName })
    .from(investorBankAccountRequests)
    .innerJoin(investors, eq(investors.id, investorBankAccountRequests.investorId))
    .where(and(eq(investorBankAccountRequests.organizationId, organizationId), eq(investorBankAccountRequests.status, "pending")))
    .orderBy(investorBankAccountRequests.submittedAt)
    .limit(200);
  return rows.map(({ last4: l4, ...r }) => ({ ...r, accountMasked: maskAccount(l4) }));
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export async function getClassification(db: Db, organizationId: string, investorId: string) {
  const [r] = await db
    .select()
    .from(investorClassifications)
    .where(and(eq(investorClassifications.investorId, investorId), eq(investorClassifications.organizationId, organizationId)))
    .limit(1);
  return r ?? null;
}

export async function saveClassificationCore(
  db: Db,
  input: { organizationId: string; investorId: string; actor: BankActor; fields: Record<string, unknown> },
): Promise<BankCoreResult> {
  const v = validateClassification(input.fields as Partial<Record<keyof ClassificationInput, unknown>>);
  if (!v.ok) return v;
  const inv = await loadInvestorInOrg(db, input.organizationId, input.investorId);
  if (!inv) return { ok: false, error: "Investor not found in your organization." };
  return db.transaction(async (tx): Promise<BankCoreResult> => {
    const [before] = await tx
      .select()
      .from(investorClassifications)
      .where(and(eq(investorClassifications.investorId, input.investorId), eq(investorClassifications.organizationId, input.organizationId)))
      .limit(1);
    const now = new Date();
    await tx
      .insert(investorClassifications)
      .values({ investorId: input.investorId, organizationId: input.organizationId, ...v.value, updatedByAppUserId: input.actor.appUserId })
      .onConflictDoUpdate({
        target: investorClassifications.investorId,
        set: { ...v.value, updatedByAppUserId: input.actor.appUserId, updatedAt: now },
        setWhere: eq(investorClassifications.organizationId, input.organizationId),
      });
    await recordAuditEvent(
      {
        actorUserId: input.actor.appUserId,
        organizationId: input.organizationId,
        action: "investor.classification_updated",
        entityType: "investor",
        entityId: input.investorId,
        before: before
          ? { kind: before.investorKind, residency: before.residencyStatus, accreditation: before.accreditation, isPep: before.isPep }
          : null,
        after: { kind: v.value.investorKind, residency: v.value.residencyStatus, taxResidency: v.value.taxResidencyCountry, accreditation: v.value.accreditation, isPep: v.value.isPep },
        ipAddress: input.actor.ipAddress ?? null,
        userAgent: input.actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true };
  });
}

