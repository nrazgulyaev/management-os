import "server-only";

/**
 * Investor KYC (manual review) + investor e-signature — core logic
 * (Stage 10.7 Phase 4 #3).
 *
 * Every function takes EXPLICIT ids (organizationId, investorId, ...) and does
 * no cookie/session work, so the callers decide who the actor is:
 *   - investor-portal actions resolve investorId + organizationId from the
 *     investor SESSION (never from the client);
 *   - operator actions resolve organizationId via requireOrgId().
 * Every query is org-scoped. This module is not a "use server" file, so none
 * of these functions is a public RPC.
 */

import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { isUniqueViolation } from "@/lib/db/errors";
import { documents } from "@/lib/db/schema/documents";
import {
  capitalCommitments,
  investors,
} from "@/lib/db/schema/investor-capital";
import {
  investorCommitmentSignatures,
  investorKycDocuments,
  investorKycSubmissions,
} from "@/lib/db/schema/investor-kyc-esign";
import { projects } from "@/lib/db/schema/projects";
import { esignEnvelopes } from "@/lib/db/schema/esign-envelopes";
import { recordAuditEvent } from "@/features/audit/services";
import {
  agreementDateUtc,
  isPlausibleSignerName,
  type AgreementPayload,
} from "@/lib/esign/agreement";
import { getEsignProvider, getKycProvider } from "@/lib/esign/provider";
import {
  mirrorInvestorKycDecisionTx,
  purgeSlotTx,
  registerStagedIdentityDocTx,
  removeObjectsBestEffort,
  submitSubjectDocsTx,
} from "@/lib/identity-docs/core";
import { validateIdentityMeta, type IdentityMetaInput } from "@/lib/identity-docs/rules";
import {
  KYC_BUCKET,
  KYC_UPLOAD_MAX_BYTES,
  KYC_UPLOAD_MIME_TYPES,
  canReviewKyc,
  canSubmitKyc,
  isIssuedKycPath,
  isKycDocKind,
  kycEntityKind,
  kycGateDecision,
  missingKycDocKinds,
  normalizeKycStatus,
  requiredKycDocKinds,
  type KycDocKind,
} from "@/lib/investor-kyc/rules";

type Db = ReturnType<typeof requireDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | Tx;

export type CoreResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface Actor {
  /** app_users.id of an operator; null for investor-driven events. */
  userId: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const orgScopedCommitment = (organizationId: string) =>
  // capital_commitments.organization_id is a legacy-nullable column (see
  // commitment-actions.ts); investor ownership is the primary tenant anchor.
  or(
    isNull(capitalCommitments.organizationId),
    eq(capitalCommitments.organizationId, organizationId),
  );

async function loadInvestor(db: DbOrTx, organizationId: string, investorId: string) {
  const [row] = await db
    .select()
    .from(investors)
    .where(and(eq(investors.id, investorId), eq(investors.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

/**
 * Throws a clear Error unless the investor's KYC is approved or an explicit
 * operator override is recorded. Used by commitment "mark signed" and
 * drawdown request. Cross-org / unknown investor reads as "not found".
 */
export async function assertInvestorKycCleared(
  db: DbOrTx,
  organizationId: string,
  investorId: string,
): Promise<void> {
  const [inv] = await db
    .select({
      kycStatus: investors.kycStatus,
      kycOverrideAt: investors.kycOverrideAt,
    })
    .from(investors)
    .where(and(eq(investors.id, investorId), eq(investors.organizationId, organizationId)))
    .limit(1);
  if (!inv) throw new Error("Investor not found in your organization.");
  const decision = kycGateDecision(inv);
  if (!decision.cleared) throw new Error(decision.message);
}

/**
 * Of the given investors, those NOT cleared by the KYC gate (not approved and
 * no override) — for multi-investor flows (capital calls) that must name who
 * blocks them. Org-scoped: an id outside the org is reported as blocked.
 */
export async function listKycBlockedInvestors(
  db: DbOrTx,
  organizationId: string,
  investorIds: string[],
): Promise<Array<{ investorCode: string; legalName: string }>> {
  if (investorIds.length === 0) return [];
  const rows = await db
    .select({
      id: investors.id,
      investorCode: investors.investorCode,
      legalName: investors.legalName,
      kycStatus: investors.kycStatus,
      kycOverrideAt: investors.kycOverrideAt,
    })
    .from(investors)
    .where(and(eq(investors.organizationId, organizationId), inArray(investors.id, investorIds)));
  const found = new Set(rows.map((r) => r.id));
  const blocked = rows
    .filter((r) => !kycGateDecision(r).cleared)
    .map((r) => ({ investorCode: r.investorCode, legalName: r.legalName }));
  for (const id of investorIds) {
    if (!found.has(id)) blocked.push({ investorCode: id.slice(0, 8), legalName: "unknown investor" });
  }
  return blocked;
}

// ---------------------------------------------------------------------------
// KYC: stage a document
// ---------------------------------------------------------------------------

export interface StageKycDocInput {
  organizationId: string;
  investorId: string;
  docKind: string;
  /** Storage path previously issued by the server for this investor. */
  path: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string | null;
  /**
   * Identity metadata (doc type / country / expiry / optional number) for the
   * ID and company-deed kinds. The portal always sends it; when present it is
   * validated and registered in the shared identity_documents store so staff
   * can view (audited) and the retention job can manage the file.
   */
  identity?: IdentityMetaInput;
}

/** KYC doc kinds that are identity documents -> identity_documents slot. */
const KYC_IDENTITY_SLOT: Partial<Record<KycDocKind, number>> = { id_document: 0, company_deed: 1 };

export async function stageKycDocumentCore(
  db: Db,
  input: StageKycDocInput,
): Promise<CoreResult<{ documentId: string }>> {
  const { organizationId, investorId } = input;
  const inv = await loadInvestor(db, organizationId, investorId);
  if (!inv) return { ok: false, error: "Investor not found." };
  const status = normalizeKycStatus(inv.kycStatus);
  if (!canSubmitKyc(status)) {
    return {
      ok: false,
      error:
        status === "approved"
          ? "Your KYC is already approved."
          : "Your KYC is under review — documents can be changed after the review.",
    };
  }
  if (!isKycDocKind(input.docKind)) return { ok: false, error: "Unknown document type." };
  const kind = kycEntityKind(inv.legalEntityType);
  if (!requiredKycDocKinds(kind).includes(input.docKind)) {
    return { ok: false, error: "This document type is not needed for your entity type." };
  }
  // The path came back from the client: it must be one WE issued for this
  // investor (org + investor prefix, server uuid shape) — never arbitrary.
  if (!isIssuedKycPath(input.path, organizationId, investorId)) {
    return { ok: false, error: "Upload not recognised." };
  }
  if (!KYC_UPLOAD_MIME_TYPES.includes(input.mimeType) || input.sizeBytes > KYC_UPLOAD_MAX_BYTES) {
    return { ok: false, error: "Upload not recognised." };
  }

  const identitySlot = KYC_IDENTITY_SLOT[input.docKind];
  if (identitySlot !== undefined && input.identity) {
    const m = validateIdentityMeta(input.identity, { subject: "investor", slot: identitySlot });
    if (!m.ok) return { ok: false, error: m.error };
  }

  const replacedPaths: string[] = [];
  try {
    const documentId = await db.transaction(async (tx) => {
      // Replace any staged document of the same kind.
      const old = await tx
        .select({ id: investorKycDocuments.id, documentId: investorKycDocuments.documentId })
        .from(investorKycDocuments)
        .where(
          and(
            eq(investorKycDocuments.organizationId, organizationId),
            eq(investorKycDocuments.investorId, investorId),
            eq(investorKycDocuments.docKind, input.docKind),
            isNull(investorKycDocuments.submissionId),
          ),
        );
      for (const o of old) {
        await tx.delete(investorKycDocuments).where(eq(investorKycDocuments.id, o.id));
        await tx
          .update(documents)
          .set({ status: "archived", updatedAt: new Date() })
          .where(and(eq(documents.id, o.documentId), eq(documents.organizationId, organizationId)));
      }
      const [doc] = await tx
        .insert(documents)
        .values({
          organizationId,
          title: `KYC — ${input.docKind} — ${inv.investorCode}`,
          documentType: "kyc",
          entityType: "investor_kyc",
          entityId: investorId,
          storageBucket: KYC_BUCKET,
          storagePath: input.path,
          fileName: input.fileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          // Sensitive identity documents: operators only, never portal-visible.
          visibility: "operator_only",
          status: "active",
          uploadedBy: input.uploadedBy,
        })
        .returning({ id: documents.id });
      await tx.insert(investorKycDocuments).values({
        organizationId,
        investorId,
        submissionId: null,
        docKind: input.docKind,
        documentId: doc!.id,
      });
      if (identitySlot !== undefined && input.identity) {
        const reg = await registerStagedIdentityDocTx(tx, {
          organizationId,
          subjectType: "investor",
          subjectId: investorId,
          slot: identitySlot,
          path: input.path,
          fileName: input.fileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          meta: input.identity,
          uploadedBy: input.uploadedBy,
          sourceDocumentId: doc!.id,
        });
        if (!reg.ok) throw new Error(reg.error);
        replacedPaths.push(...reg.replacedPaths);
      }
      return doc!.id;
    });
    await removeObjectsBestEffort(replacedPaths);
    return { ok: true, documentId };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "This file was already attached." };
    throw e;
  }
}

export async function removeStagedKycDocumentCore(
  db: Db,
  input: { organizationId: string; investorId: string; docKind: string },
): Promise<CoreResult> {
  const { organizationId, investorId } = input;
  const inv = await loadInvestor(db, organizationId, investorId);
  if (!inv) return { ok: false, error: "Investor not found." };
  if (!canSubmitKyc(normalizeKycStatus(inv.kycStatus))) {
    return { ok: false, error: "Documents cannot be changed while KYC is under review or approved." };
  }
  const removedPaths: string[] = [];
  await db.transaction(async (tx) => {
    const old = await tx
      .select({ id: investorKycDocuments.id, documentId: investorKycDocuments.documentId })
      .from(investorKycDocuments)
      .where(
        and(
          eq(investorKycDocuments.organizationId, organizationId),
          eq(investorKycDocuments.investorId, investorId),
          eq(investorKycDocuments.docKind, input.docKind),
          isNull(investorKycDocuments.submissionId),
        ),
      );
    for (const o of old) {
      await tx.delete(investorKycDocuments).where(eq(investorKycDocuments.id, o.id));
      await tx
        .update(documents)
        .set({ status: "archived", updatedAt: new Date() })
        .where(and(eq(documents.id, o.documentId), eq(documents.organizationId, organizationId)));
    }
    const slot = isKycDocKind(input.docKind) ? KYC_IDENTITY_SLOT[input.docKind] : undefined;
    if (slot !== undefined && old.length > 0) {
      removedPaths.push(...(await purgeSlotTx(tx, organizationId, "investor", investorId, slot, "removed_by_investor")));
    }
  });
  await removeObjectsBestEffort(removedPaths);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// KYC: submit (investor) / review (operator) / override (operator)
// ---------------------------------------------------------------------------

export async function submitKycCore(
  db: Db,
  input: { organizationId: string; investorId: string; actor: Actor },
): Promise<CoreResult<{ submissionId: string }>> {
  const { organizationId, investorId, actor } = input;
  return db.transaction(async (tx): Promise<CoreResult<{ submissionId: string }>> => {
    // Row lock: two concurrent submits serialize, the second sees 'submitted'.
    const [inv] = await tx
      .select()
      .from(investors)
      .where(and(eq(investors.id, investorId), eq(investors.organizationId, organizationId)))
      .for("update")
      .limit(1);
    if (!inv) return { ok: false, error: "Investor not found." };
    const status = normalizeKycStatus(inv.kycStatus);
    if (status === "submitted") {
      return { ok: false, error: "Your documents are already submitted and awaiting review." };
    }
    if (status === "approved") return { ok: false, error: "Your KYC is already approved." };

    const kind = kycEntityKind(inv.legalEntityType);
    const staged = await tx
      .select({ id: investorKycDocuments.id, docKind: investorKycDocuments.docKind })
      .from(investorKycDocuments)
      .where(
        and(
          eq(investorKycDocuments.organizationId, organizationId),
          eq(investorKycDocuments.investorId, investorId),
          isNull(investorKycDocuments.submissionId),
        ),
      );
    const missing = missingKycDocKinds(kind, staged.map((s) => s.docKind));
    if (missing.length > 0) {
      return {
        ok: false,
        error: `Please upload all required documents first (missing: ${missing.join(", ").replace(/_/g, " ")}).`,
      };
    }

    const now = new Date();
    const provider = getKycProvider();
    const [sub] = await tx
      .insert(investorKycSubmissions)
      .values({
        organizationId,
        investorId,
        entityKind: kind,
        status: "submitted",
        method: provider.method,
        submittedAt: now,
      })
      .returning({ id: investorKycSubmissions.id });
    await tx
      .update(investorKycDocuments)
      .set({ submissionId: sub!.id })
      .where(
        and(
          eq(investorKycDocuments.organizationId, organizationId),
          eq(investorKycDocuments.investorId, investorId),
          isNull(investorKycDocuments.submissionId),
        ),
      );
    await submitSubjectDocsTx(tx, organizationId, "investor", investorId);
    await tx
      .update(investors)
      .set({
        kycStatus: "submitted",
        kycSubmittedAt: now,
        kycReviewedAt: null,
        kycReviewedBy: null,
        kycRejectionReason: null,
        updatedAt: now,
      })
      .where(and(eq(investors.id, investorId), eq(investors.organizationId, organizationId)));
    await recordAuditEvent(
      {
        actorUserId: actor.userId,
        organizationId,
        action: "investor.kyc_submitted",
        entityType: "investor",
        entityId: investorId,
        before: { kycStatus: status },
        after: { kycStatus: "submitted" },
        metadata: { submissionId: sub!.id, method: provider.method, entityKind: kind, channel: "investor_portal" },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true, submissionId: sub!.id };
  });
}

export async function reviewKycCore(
  db: Db,
  input: {
    organizationId: string;
    investorId: string;
    decision: "approve" | "reject";
    reason?: string | null;
    actor: Actor;
  },
): Promise<CoreResult> {
  const { organizationId, investorId, decision, actor } = input;
  const reason = (input.reason ?? "").trim();
  if (decision === "reject" && reason.length < 3) {
    return { ok: false, error: "A rejection reason is required (min 3 characters)." };
  }
  return db.transaction(async (tx): Promise<CoreResult> => {
    const now = new Date();
    const next = decision === "approve" ? "approved" : "rejected";
    // Status guard in the WHERE: only a 'submitted' record can be decided, and
    // two concurrent reviewers cannot both win.
    const updated = await tx
      .update(investors)
      .set({
        kycStatus: next,
        kycReviewedAt: now,
        kycReviewedBy: actor.userId,
        kycRejectionReason: decision === "reject" ? reason : null,
        updatedAt: now,
      })
      .where(
        and(
          eq(investors.id, investorId),
          eq(investors.organizationId, organizationId),
          eq(investors.kycStatus, "submitted"),
        ),
      )
      .returning({ id: investors.id });
    if (updated.length === 0) {
      const inv = await loadInvestor(tx, organizationId, investorId);
      if (!inv) return { ok: false, error: "Investor not found in your organization." };
      if (!canReviewKyc(normalizeKycStatus(inv.kycStatus))) {
        return { ok: false, error: "There is no submitted KYC awaiting review for this investor." };
      }
      return { ok: false, error: "KYC was just reviewed by someone else." };
    }
    await mirrorInvestorKycDecisionTx(tx, {
      organizationId,
      investorId,
      decision,
      reason: decision === "reject" ? reason : null,
      actorUserId: actor.userId,
    });
    await tx
      .update(investorKycSubmissions)
      .set({
        status: next,
        reviewedAt: now,
        reviewedBy: actor.userId,
        rejectionReason: decision === "reject" ? reason : null,
      })
      .where(
        and(
          eq(investorKycSubmissions.organizationId, organizationId),
          eq(investorKycSubmissions.investorId, investorId),
          eq(investorKycSubmissions.status, "submitted"),
        ),
      );
    await recordAuditEvent(
      {
        actorUserId: actor.userId,
        organizationId,
        action: decision === "approve" ? "investor.kyc_approved" : "investor.kyc_rejected",
        entityType: "investor",
        entityId: investorId,
        before: { kycStatus: "submitted" },
        after: { kycStatus: next },
        metadata: { reason: decision === "reject" ? reason : null, method: "manual" },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true };
  });
}

export async function setKycOverrideCore(
  db: Db,
  input: {
    organizationId: string;
    investorId: string;
    /** null clears the override. */
    reason: string | null;
    actor: Actor;
  },
): Promise<CoreResult> {
  const { organizationId, investorId, actor } = input;
  const reason = (input.reason ?? "").trim();
  const clearing = input.reason === null;
  if (!clearing && reason.length < 10) {
    return { ok: false, error: "An override reason is required (min 10 characters)." };
  }
  return db.transaction(async (tx): Promise<CoreResult> => {
    const now = new Date();
    const updated = await tx
      .update(investors)
      .set(
        clearing
          ? { kycOverrideAt: null, kycOverrideBy: null, kycOverrideReason: null, updatedAt: now }
          : { kycOverrideAt: now, kycOverrideBy: actor.userId, kycOverrideReason: reason, updatedAt: now },
      )
      .where(and(eq(investors.id, investorId), eq(investors.organizationId, organizationId)))
      .returning({ id: investors.id });
    if (updated.length === 0) return { ok: false, error: "Investor not found in your organization." };
    await recordAuditEvent(
      {
        actorUserId: actor.userId,
        organizationId,
        action: clearing ? "investor.kyc_override_cleared" : "investor.kyc_override_granted",
        entityType: "investor",
        entityId: investorId,
        before: null,
        after: { override: !clearing },
        metadata: { reason: clearing ? null : reason },
        ipAddress: actor.ipAddress ?? null,
        userAgent: actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// e-Signature on a commitment
// ---------------------------------------------------------------------------

export interface SignCommitmentInput {
  organizationId: string;
  investorId: string;
  commitmentId: string;
  typedName: string;
  consent: boolean;
  signerEmail: string | null;
  actor: Actor;
  now?: Date;
}

export async function signCommitmentCore(
  db: Db,
  input: SignCommitmentInput,
): Promise<CoreResult<{ signatureId: string; agreementHash: string; signedAt: Date }>> {
  const { organizationId, investorId, commitmentId, actor } = input;
  if (input.consent !== true) {
    return { ok: false, error: "Please tick the consent box to sign." };
  }
  if (!isPlausibleSignerName(input.typedName)) {
    return { ok: false, error: "Please type your full legal name." };
  }
  const now = input.now ?? new Date();

  try {
    return await db.transaction(
      async (tx): Promise<CoreResult<{ signatureId: string; agreementHash: string; signedAt: Date }>> => {
        const inv = await loadInvestor(tx, organizationId, investorId);
        if (!inv) return { ok: false, error: "Investor not found." };

        // The commitment must belong to THIS investor (and org) — a forged id
        // of another investor's commitment reads as "not found".
        const [c] = await tx
          .select({
            id: capitalCommitments.id,
            commitmentCode: capitalCommitments.commitmentCode,
            status: capitalCommitments.status,
            signedAt: capitalCommitments.signedAt,
            committedAmountMinor: capitalCommitments.committedAmountMinor,
            committedCurrency: capitalCommitments.committedCurrency,
            committedAmountUsdMinor: capitalCommitments.committedAmountUsdMinor,
            profitSharePercent: capitalCommitments.profitSharePercent,
            capitalReturnPriority: capitalCommitments.capitalReturnPriority,
            projectId: capitalCommitments.projectId,
            projectName: projects.name,
          })
          .from(capitalCommitments)
          .leftJoin(projects, eq(projects.id, capitalCommitments.projectId))
          .where(
            and(
              eq(capitalCommitments.id, commitmentId),
              eq(capitalCommitments.investorId, investorId),
              orgScopedCommitment(organizationId),
            ),
          )
          .for("update", { of: capitalCommitments })
          .limit(1);
        if (!c) return { ok: false, error: "Commitment not found." };
        if (c.status !== "active") {
          return { ok: false, error: "This commitment can no longer be signed." };
        }

        const [already] = await tx
          .select({ id: investorCommitmentSignatures.id })
          .from(investorCommitmentSignatures)
          .where(
            and(
              eq(investorCommitmentSignatures.commitmentId, c.id),
              eq(investorCommitmentSignatures.investorId, investorId),
            ),
          )
          .limit(1);
        if (already || c.signedAt) {
          return { ok: false, error: "This commitment is already signed." };
        }

        // A verified (one-time-code) signing request is open for this commitment:
        // the typed-name shortcut must not bypass it (revoke the request to use it).
        const [pendingEnvelope] = await tx
          .select({ id: esignEnvelopes.id })
          .from(esignEnvelopes)
          .where(
            and(
              eq(esignEnvelopes.organizationId, organizationId),
              eq(esignEnvelopes.subjectType, "investor_commitment"),
              eq(esignEnvelopes.subjectId, c.id),
              inArray(esignEnvelopes.status, ["sent", "viewed", "otp_verified"]),
              sql`${esignEnvelopes.tokenExpiresAt} > now()`,
            ),
          )
          .limit(1);
        if (pendingEnvelope) {
          return {
            ok: false,
            error: "A signing request with one-time-code verification is open for this commitment. Please sign it there.",
          };
        }

        const decision = kycGateDecision(inv);
        if (!decision.cleared) {
          return {
            ok: false,
            error:
              "Your identity verification (KYC) must be approved before you can sign. " +
              (normalizeKycStatus(inv.kycStatus) === "submitted"
                ? "Your documents are awaiting review."
                : "Please complete the verification step first."),
          };
        }

        const payload: AgreementPayload = {
          commitmentCode: c.commitmentCode,
          committedAmountMinor: c.committedAmountMinor.toString(),
          committedCurrency: c.committedCurrency,
          committedAmountUsdMinor: c.committedAmountUsdMinor.toString(),
          profitSharePercent: String(c.profitSharePercent),
          capitalReturnPriority: c.capitalReturnPriority,
          projectId: c.projectId,
          projectName: c.projectName ?? null,
          investorLegalName: inv.legalName,
          investorCode: inv.investorCode,
          agreementDate: agreementDateUtc(now),
          termsVersion: 1,
        };
        const evidence = await getEsignProvider().buildEvidence({
          payload,
          typedName: input.typedName,
        });

        const [sig] = await tx
          .insert(investorCommitmentSignatures)
          .values({
            organizationId,
            commitmentId: c.id,
            investorId,
            investorCode: inv.investorCode,
            signerName: evidence.signerName,
            signerEmail: input.signerEmail,
            method: evidence.method,
            providerRef: evidence.providerRef,
            consentText: evidence.consentText,
            agreementHash: evidence.agreementHash,
            agreementPayload: evidence.agreementPayload,
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
            signedAt: now,
          })
          .returning({ id: investorCommitmentSignatures.id });

        // The commitment's "signed" state is its existing signed_at column
        // (status stays 'active' — no new status invented).
        await tx
          .update(capitalCommitments)
          .set({
            signedAt: sql`coalesce(${capitalCommitments.signedAt}, ${agreementDateUtc(now)}::date)`,
            updatedAt: now,
          })
          .where(and(eq(capitalCommitments.id, c.id), eq(capitalCommitments.investorId, investorId)));

        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            organizationId,
            action: "capital_commitment.investor_signed",
            entityType: "capital_commitment",
            entityId: c.id,
            before: { signedAt: null },
            after: { signedAt: agreementDateUtc(now) },
            metadata: {
              investorId,
              investorCode: inv.investorCode,
              method: evidence.method,
              agreementHash: evidence.agreementHash,
              kycGate: decision.via,
              channel: "investor_portal",
            },
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent ?? null,
          },
          { tx },
        );
        return { ok: true, signatureId: sig!.id, agreementHash: evidence.agreementHash, signedAt: now };
      },
    );
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "This commitment is already signed." };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Reads (org + investor scoped)
// ---------------------------------------------------------------------------

export interface KycOverview {
  investorId: string;
  kycStatus: ReturnType<typeof normalizeKycStatus>;
  entityKind: "individual" | "company";
  requiredKinds: readonly KycDocKind[];
  submittedAt: Date | null;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  override: { at: Date; reason: string | null } | null;
  /** Documents of the CURRENT view: staged ones, or the latest submission's. */
  documents: Array<{
    kind: string;
    documentId: string;
    fileName: string | null;
    staged: boolean;
    uploadedAt: Date;
  }>;
  /** Review history, newest first. */
  history: Array<{
    id: string;
    status: string;
    method: string;
    submittedAt: Date;
    reviewedAt: Date | null;
    rejectionReason: string | null;
  }>;
}

export async function getKycOverview(
  db: DbOrTx,
  organizationId: string,
  investorId: string,
): Promise<KycOverview | null> {
  const inv = await loadInvestor(db, organizationId, investorId);
  if (!inv) return null;
  const kind = kycEntityKind(inv.legalEntityType);
  const history = await db
    .select()
    .from(investorKycSubmissions)
    .where(
      and(
        eq(investorKycSubmissions.organizationId, organizationId),
        eq(investorKycSubmissions.investorId, investorId),
      ),
    )
    .orderBy(desc(investorKycSubmissions.submittedAt))
    .limit(10);
  const latest = history[0] ?? null;
  const staged = await db
    .select({
      kind: investorKycDocuments.docKind,
      documentId: investorKycDocuments.documentId,
      fileName: documents.fileName,
      uploadedAt: investorKycDocuments.createdAt,
      submissionId: investorKycDocuments.submissionId,
    })
    .from(investorKycDocuments)
    .innerJoin(documents, eq(documents.id, investorKycDocuments.documentId))
    .where(
      and(
        eq(investorKycDocuments.organizationId, organizationId),
        eq(investorKycDocuments.investorId, investorId),
        latest
          ? or(isNull(investorKycDocuments.submissionId), eq(investorKycDocuments.submissionId, latest.id))
          : isNull(investorKycDocuments.submissionId),
      ),
    )
    .orderBy(investorKycDocuments.createdAt);
  return {
    investorId,
    kycStatus: normalizeKycStatus(inv.kycStatus),
    entityKind: kind,
    requiredKinds: requiredKycDocKinds(kind),
    submittedAt: inv.kycSubmittedAt,
    reviewedAt: inv.kycReviewedAt,
    rejectionReason: inv.kycRejectionReason,
    override: inv.kycOverrideAt ? { at: inv.kycOverrideAt, reason: inv.kycOverrideReason } : null,
    documents: staged.map((d) => ({
      kind: d.kind,
      documentId: d.documentId,
      fileName: d.fileName,
      staged: d.submissionId === null,
      uploadedAt: d.uploadedAt,
    })),
    history: history.map((h) => ({
      id: h.id,
      status: h.status,
      method: h.method,
      submittedAt: h.submittedAt,
      reviewedAt: h.reviewedAt,
      rejectionReason: h.rejectionReason,
    })),
  };
}

export interface CommitmentSignatureView {
  id: string;
  commitmentId: string;
  commitmentCode: string | null;
  signerName: string;
  signerEmail: string | null;
  method: string;
  consentText: string;
  agreementHash: string;
  ipAddress: string | null;
  userAgent: string | null;
  signedAt: Date;
}

/** Signatures of one investor (optionally one commitment), org-scoped. */
export async function listInvestorSignatures(
  db: DbOrTx,
  organizationId: string,
  investorId: string,
  commitmentId?: string,
): Promise<CommitmentSignatureView[]> {
  const rows = await db
    .select({
      id: investorCommitmentSignatures.id,
      commitmentId: investorCommitmentSignatures.commitmentId,
      commitmentCode: capitalCommitments.commitmentCode,
      signerName: investorCommitmentSignatures.signerName,
      signerEmail: investorCommitmentSignatures.signerEmail,
      method: investorCommitmentSignatures.method,
      consentText: investorCommitmentSignatures.consentText,
      agreementHash: investorCommitmentSignatures.agreementHash,
      ipAddress: investorCommitmentSignatures.ipAddress,
      userAgent: investorCommitmentSignatures.userAgent,
      signedAt: investorCommitmentSignatures.signedAt,
    })
    .from(investorCommitmentSignatures)
    .leftJoin(capitalCommitments, eq(capitalCommitments.id, investorCommitmentSignatures.commitmentId))
    .where(
      and(
        eq(investorCommitmentSignatures.organizationId, organizationId),
        eq(investorCommitmentSignatures.investorId, investorId),
        commitmentId ? eq(investorCommitmentSignatures.commitmentId, commitmentId) : undefined,
      ),
    )
    .orderBy(desc(investorCommitmentSignatures.signedAt));
  return rows;
}

// ---------------------------------------------------------------------------
// Portal prompt
// ---------------------------------------------------------------------------

/**
 * KYC fields for the portal's "complete your verification" banner. The
 * investorId MUST come from the investor session (never from the client);
 * the row is the investor's own, resolved through its own organization.
 */
export async function getInvestorKycPromptState(
  db: DbOrTx,
  sessionInvestorId: string,
): Promise<{
  kycStatus: string;
  kycOverrideAt: Date | null;
  rejectionReason: string | null;
} | null> {
  const [own] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, sessionInvestorId))
    .limit(1);
  if (!own) return null;
  const inv = await loadInvestor(db, own.organizationId, sessionInvestorId);
  if (!inv) return null;
  return {
    kycStatus: inv.kycStatus,
    kycOverrideAt: inv.kycOverrideAt ?? null,
    rejectionReason: inv.kycRejectionReason ?? null,
  };
}
