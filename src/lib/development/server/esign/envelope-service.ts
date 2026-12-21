import "server-only";

// Server-only (NOT "use server"): internal service for the buyer-contract
// e-signature ceremony. Org-scoped reads/writes take an explicit organizationId
// that callers derive from requireOrgId(); signer-side functions derive the org
// from the envelope found by the hashed link token.

import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { contacts } from "@/lib/db/schema/contacts";
import { capitalCommitments, investors } from "@/lib/db/schema/investor-capital";
import { projects, villas } from "@/lib/db/schema/projects";
import { contractGroups, contracts } from "@/lib/db/schema/sales";
import {
  esignEnvelopes,
  esignEvents,
  type EsignEnvelope,
  type EsignEvent,
} from "@/lib/db/schema/esign-envelopes";
import { recordAuditEvent } from "@/features/audit/services";
import {
  ESIGN_OTP_MAX_ATTEMPTS,
  ESIGN_OTP_TTL_MINUTES,
  canSendOtp,
  canSign,
  checkOtp,
  effectiveStatus,
  generateOtp,
  generateSalt,
  generateToken,
  hashOtp,
  hashSnapshot,
  hashToken,
  isPlausibleEmail,
  maskEmail,
  otpExpiry,
  tokenExpiry,
  consentTextFor,
  ESIGN_SUBJECT_CONTRACT_GROUP,
  ESIGN_SUBJECT_INVESTOR_COMMITMENT,
  type ContractSnapshot,
  type InvestorCommitmentSnapshot,
} from "@/lib/esign/envelope-pure";
import { applyInvestorEnvelopeSignature, buildLiveInvestorDocument } from "./investor-document";
import { isPlausibleSignerName, normalizeSignerName } from "@/lib/esign/agreement";
import {
  getBuyerEsignProvider,
  type DeliveryOutcome,
  type OtpChannel,
  type OtpChannelOption,
} from "@/lib/esign/envelope-provider";

type Db = NonNullable<ReturnType<typeof getDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Writer = Db | Tx;

export interface RequestCtx {
  ip: string | null;
  userAgent: string | null;
}

export type Fail = { ok: false; error: string; code?: string };

const SIGNABLE_GROUP_STATUSES = ["draft", "pending_signature", "partial_signed"];
const LIVE_STATUSES = ["sent", "viewed", "otp_verified"];

// ---- document snapshot ----------------------------------------------------------

export interface LiveDocument {
  snapshot: ContractSnapshot;
  hash: string;
  title: string;
  groupStatus: string;
  contactEmail: string | null;
  contactName: string;
}

/** Re-reads the contract terms from the DB (org-scoped) and hashes them. */
export async function buildLiveDocument(
  w: Writer,
  organizationId: string,
  contractGroupId: string,
): Promise<LiveDocument | null> {
  const [head] = await w
    .select({
      group: contractGroups,
      contactName: contacts.fullName,
      contactEmail: contacts.email,
      unitCode: villas.unitCode,
      projectName: projects.name,
    })
    .from(contractGroups)
    .innerJoin(contacts, eq(contacts.id, contractGroups.contactId))
    .innerJoin(villas, eq(villas.id, contractGroups.villaId))
    .innerJoin(projects, eq(projects.id, contractGroups.projectId))
    .where(
      and(eq(contractGroups.id, contractGroupId), eq(contractGroups.organizationId, organizationId)),
    )
    .limit(1);
  if (!head) return null;
  const parts = await w
    .select()
    .from(contracts)
    .where(and(eq(contracts.contractGroupId, contractGroupId), ne(contracts.status, "cancelled")))
    .orderBy(asc(contracts.sequence));
  const g = head.group;
  const snapshot: ContractSnapshot = {
    version: 1,
    contractGroupId: g.id,
    groupType: g.groupType,
    projectName: head.projectName,
    unitCode: head.unitCode,
    buyerName: head.contactName,
    contractDate: String(g.contractDate),
    totalUsdMinor: g.totalContractValueUsdMinor.toString(),
    totalIdrMinor: g.totalContractValueIdrMinor.toString(),
    fxRate: String(g.fxRateAtSigning),
    parts: parts.map((p) => ({
      sequence: p.sequence,
      componentType: p.componentType,
      componentName: p.componentName,
      amountUsdMinor: p.amountUsdMinor.toString(),
      amountIdrMinor: p.amountIdrMinor.toString(),
      taxRate: String(p.taxRate),
      taxBearer: p.taxBearer,
      taxAmountUsdMinor: p.taxAmountUsdMinor.toString(),
    })),
  };
  return {
    snapshot,
    hash: hashSnapshot(snapshot),
    title: `Sale and purchase agreement — ${head.projectName} ${head.unitCode}`,
    groupStatus: g.status,
    contactEmail: head.contactEmail,
    contactName: head.contactName,
  };
}

// ---- subject dispatch (buyer contract vs investor commitment) -------------------

const isInvestorEnv = (e: Pick<EsignEnvelope, "subjectType">) => e.subjectType === ESIGN_SUBJECT_INVESTOR_COMMITMENT;
const noun = (e: Pick<EsignEnvelope, "subjectType">) => (isInvestorEnv(e) ? "commitment" : "contract");

interface LiveCheck {
  /** Hash of the terms as they are in the DB right now (null = document gone). */
  hash: string | null;
  /** Document still matches the frozen hash AND is still in a signable state. */
  ok: boolean;
  /** Human reason when !ok (stored as voided_reason). */
  reason: string;
  /** Investor envelopes: KYC gate message when the signer is not cleared, else null. */
  kycBlock: string | null;
  statusNow: string | null;
}

async function liveCheck(w: Writer, e: EsignEnvelope, opts?: { lock?: boolean }): Promise<LiveCheck> {
  if (isInvestorEnv(e)) {
    const live =
      e.subjectId && e.investorId
        ? await buildLiveInvestorDocument(w, e.organizationId, e.subjectId, e.investorId, opts)
        : null;
    const same = !!live && live.hash === e.documentHash;
    return {
      hash: live?.hash ?? null,
      ok: same && !!live?.signable,
      reason: !live
        ? "Commitment no longer available"
        : !same
          ? "Commitment terms changed after sending"
          : live.alreadySigned
            ? "Commitment is already signed"
            : `Commitment is now "${live.commitmentStatus}"`,
      kycBlock: live && !live.kycCleared ? live.kycMessage : null,
      statusNow: live?.commitmentStatus ?? null,
    };
  }
  const live = e.contractGroupId ? await buildLiveDocument(w, e.organizationId, e.contractGroupId) : null;
  const same = !!live && live.hash === e.documentHash;
  return {
    hash: live?.hash ?? null,
    ok: same && SIGNABLE_GROUP_STATUSES.includes(live!.groupStatus),
    reason: !live
      ? "Contract no longer available"
      : !same
        ? "Contract terms changed after sending"
        : `Contract is now "${live.groupStatus}"`,
    kycBlock: null,
    statusNow: live?.groupStatus ?? null,
  };
}

async function logEvent(
  w: Writer,
  env_: Pick<EsignEnvelope, "id" | "organizationId">,
  eventType: string,
  ctx: RequestCtx | null,
  detail?: Record<string, unknown>,
) {
  await w.insert(esignEvents).values({
    organizationId: env_.organizationId,
    envelopeId: env_.id,
    eventType,
    ipAddress: ctx?.ip ?? null,
    userAgent: ctx?.userAgent ?? null,
    detail: detail ?? null,
  });
}

async function audit(
  env_: Pick<EsignEnvelope, "id" | "organizationId">,
  action: string,
  actorUserId: string | null,
  ctx: RequestCtx | null,
  metadata: Record<string, unknown>,
) {
  await recordAuditEvent({
    organizationId: env_.organizationId,
    actorUserId,
    action,
    entityType: "esign_envelope",
    entityId: env_.id,
    metadata,
    ipAddress: ctx?.ip ?? null,
    userAgent: ctx?.userAgent ?? null,
  });
}

function baseUrl(): string {
  return (env.server.APP_BASE_URL ?? "https://development.arconique.com").replace(/\/+$/, "");
}

// ---- internal (operator) side -------------------------------------------------------

export type SendResult =
  | { ok: true; envelopeId: string; url: string; delivery: DeliveryOutcome }
  | Fail;

export async function createEnvelope(args: {
  organizationId: string;
  actorUserId: string | null;
  contractGroupId: string;
  signerName: string;
  signerEmail: string;
}): Promise<SendResult> {
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const signerName = normalizeSignerName(args.signerName);
  const signerEmail = args.signerEmail.trim().toLowerCase();
  if (!isPlausibleSignerName(signerName)) return { ok: false, error: "Enter the signer's full name." };
  if (!isPlausibleEmail(signerEmail)) return { ok: false, error: "Enter a valid signer email address." };

  const provider = getBuyerEsignProvider();
  const token = generateToken();
  const now = new Date();
  const expiresAt = tokenExpiry(now);

  const created = await db.transaction(async (tx) => {
    const doc = await buildLiveDocument(tx, args.organizationId, args.contractGroupId);
    if (!doc) return { error: "Contract not found." } as const;
    if (!SIGNABLE_GROUP_STATUSES.includes(doc.groupStatus)) {
      return { error: `A contract in status "${doc.groupStatus}" cannot be sent for signature.` } as const;
    }
    if (doc.snapshot.parts.length === 0) return { error: "This contract has no active parts to sign." } as const;

    // Replace any live envelope for this group (revoked, kept for the record).
    const live = await tx
      .select({ id: esignEnvelopes.id, organizationId: esignEnvelopes.organizationId })
      .from(esignEnvelopes)
      .where(
        and(
          eq(esignEnvelopes.contractGroupId, args.contractGroupId),
          eq(esignEnvelopes.organizationId, args.organizationId),
          inArray(esignEnvelopes.status, LIVE_STATUSES),
        ),
      );
    for (const l of live) {
      await tx
        .update(esignEnvelopes)
        .set({ status: "revoked", voidedReason: "Replaced by a newer envelope", updatedAt: now })
        .where(and(eq(esignEnvelopes.id, l.id), eq(esignEnvelopes.organizationId, args.organizationId)));
      await logEvent(tx, l, "revoked", null, { reason: "replaced" });
    }

    const [row] = await tx
      .insert(esignEnvelopes)
      .values({
        organizationId: args.organizationId,
        contractGroupId: args.contractGroupId,
        subjectType: ESIGN_SUBJECT_CONTRACT_GROUP,
        subjectId: args.contractGroupId,
        provider: provider.id,
        status: "sent",
        documentTitle: doc.title,
        documentSnapshot: doc.snapshot,
        documentHash: doc.hash,
        signerName,
        signerEmail,
        tokenHash: hashToken(token),
        tokenExpiresAt: expiresAt,
        sentBy: args.actorUserId,
        sentAt: now,
      })
      .returning();
    await logEvent(tx, row, "sent", null, {
      documentHash: doc.hash,
      signerEmail: maskEmail(signerEmail),
      provider: provider.id,
    });
    return { row, title: doc.title, hash: doc.hash, replaced: live.length } as const;
  });
  if ("error" in created) return { ok: false, error: created.error ?? "Could not create envelope." };

  const { row } = created;
  const { providerRef } = await provider.prepare({ envelopeId: row.id, documentHash: row.documentHash });
  if (providerRef) {
    await db
      .update(esignEnvelopes)
      .set({ providerRef })
      .where(and(eq(esignEnvelopes.id, row.id), eq(esignEnvelopes.organizationId, args.organizationId)));
  }
  const url = `${baseUrl()}/esign/${token}`;
  const delivery = await provider.sendSigningLink({
    organizationId: args.organizationId,
    envelopeId: row.id,
    toEmail: signerEmail,
    toName: signerName,
    url,
    documentTitle: row.documentTitle,
    expiresAt,
  });
  await logEvent(db, row, "link_emailed", null, { delivery: delivery.status });
  await audit(row, "esign.envelope.sent", args.actorUserId, null, {
    contractGroupId: args.contractGroupId,
    documentHash: row.documentHash,
    signerEmail: maskEmail(signerEmail),
    provider: provider.id,
    delivery: delivery.status,
    replacedLive: created.replaced,
  });
  return { ok: true, envelopeId: row.id, url, delivery };
}

/**
 * Sends an investor subscription / commitment document for signature
 * (migration 0230). The investor + commitment are re-verified against the org;
 * the terms are frozen as a SHA-256 snapshot exactly like a buyer contract.
 * The investor must have cleared KYC (same gate as the typed-name flow).
 */
export async function createInvestorEnvelope(args: {
  organizationId: string;
  actorUserId: string | null;
  commitmentId: string;
  signerName: string;
  signerEmail: string;
}): Promise<SendResult> {
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const signerName = normalizeSignerName(args.signerName);
  const signerEmail = args.signerEmail.trim().toLowerCase();
  if (!isPlausibleSignerName(signerName)) return { ok: false, error: "Enter the signer's full name." };
  if (!isPlausibleEmail(signerEmail)) return { ok: false, error: "Enter a valid signer email address." };

  const provider = getBuyerEsignProvider();
  const token = generateToken();
  const now = new Date();
  const expiresAt = tokenExpiry(now);

  const created = await db.transaction(async (tx) => {
    // Resolve the investor FROM the commitment inside the org (never from input).
    const [own] = await tx
      .select({ investorId: capitalCommitments.investorId })
      .from(capitalCommitments)
      .innerJoin(investors, eq(investors.id, capitalCommitments.investorId))
      .where(and(eq(capitalCommitments.id, args.commitmentId), eq(investors.organizationId, args.organizationId)))
      .limit(1);
    if (!own) return { error: "Commitment not found." } as const;
    const doc = await buildLiveInvestorDocument(tx, args.organizationId, args.commitmentId, own.investorId, {
      lock: true,
    });
    if (!doc) return { error: "Commitment not found." } as const;
    if (doc.alreadySigned) return { error: "This commitment is already signed." } as const;
    if (doc.commitmentStatus !== "active") {
      return { error: `A commitment in status "${doc.commitmentStatus}" cannot be sent for signature.` } as const;
    }
    if (!doc.kycCleared) return { error: doc.kycMessage ?? "The investor's KYC is not approved." } as const;

    const live = await tx
      .select({ id: esignEnvelopes.id, organizationId: esignEnvelopes.organizationId })
      .from(esignEnvelopes)
      .where(
        and(
          eq(esignEnvelopes.subjectType, ESIGN_SUBJECT_INVESTOR_COMMITMENT),
          eq(esignEnvelopes.subjectId, args.commitmentId),
          eq(esignEnvelopes.organizationId, args.organizationId),
          inArray(esignEnvelopes.status, LIVE_STATUSES),
        ),
      );
    for (const l of live) {
      await tx
        .update(esignEnvelopes)
        .set({ status: "revoked", voidedReason: "Replaced by a newer envelope", updatedAt: now })
        .where(and(eq(esignEnvelopes.id, l.id), eq(esignEnvelopes.organizationId, args.organizationId)));
      await logEvent(tx, l, "revoked", null, { reason: "replaced" });
    }

    const [row] = await tx
      .insert(esignEnvelopes)
      .values({
        organizationId: args.organizationId,
        contractGroupId: null,
        subjectType: ESIGN_SUBJECT_INVESTOR_COMMITMENT,
        subjectId: args.commitmentId,
        investorId: own.investorId,
        provider: provider.id,
        status: "sent",
        documentTitle: doc.title,
        documentSnapshot: doc.snapshot,
        documentHash: doc.hash,
        signerName,
        signerEmail,
        tokenHash: hashToken(token),
        tokenExpiresAt: expiresAt,
        sentBy: args.actorUserId,
        sentAt: now,
      })
      .returning();
    await logEvent(tx, row, "sent", null, {
      documentHash: doc.hash,
      signerEmail: maskEmail(signerEmail),
      provider: provider.id,
      subjectType: ESIGN_SUBJECT_INVESTOR_COMMITMENT,
    });
    return { row, replaced: live.length } as const;
  });
  if ("error" in created) return { ok: false, error: created.error ?? "Could not create envelope." };

  const { row } = created;
  const { providerRef } = await provider.prepare({ envelopeId: row.id, documentHash: row.documentHash });
  if (providerRef) {
    await db
      .update(esignEnvelopes)
      .set({ providerRef })
      .where(and(eq(esignEnvelopes.id, row.id), eq(esignEnvelopes.organizationId, args.organizationId)));
  }
  const url = `${baseUrl()}/esign/${token}`;
  const delivery = await provider.sendSigningLink({
    organizationId: args.organizationId,
    envelopeId: row.id,
    toEmail: signerEmail,
    toName: signerName,
    url,
    documentTitle: row.documentTitle,
    expiresAt,
  });
  await logEvent(db, row, "link_emailed", null, { delivery: delivery.status });
  await audit(row, "esign.envelope.sent", args.actorUserId, null, {
    subjectType: ESIGN_SUBJECT_INVESTOR_COMMITMENT,
    commitmentId: args.commitmentId,
    investorId: row.investorId,
    documentHash: row.documentHash,
    signerEmail: maskEmail(signerEmail),
    provider: provider.id,
    delivery: delivery.status,
    replacedLive: created.replaced,
  });
  return { ok: true, envelopeId: row.id, url, delivery };
}

export async function listInvestorEnvelopes(
  organizationId: string,
  commitmentId: string,
): Promise<EnvelopeListItem[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(esignEnvelopes)
    .where(
      and(
        eq(esignEnvelopes.organizationId, organizationId),
        eq(esignEnvelopes.subjectType, ESIGN_SUBJECT_INVESTOR_COMMITMENT),
        eq(esignEnvelopes.subjectId, commitmentId),
      ),
    )
    .orderBy(desc(esignEnvelopes.sentAt));
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    status: effectiveStatus(r, now),
    signerName: r.signerName,
    signerEmail: r.signerEmail,
    sentAt: r.sentAt,
    signedAt: r.signedAt,
    tokenExpiresAt: r.tokenExpiresAt,
    documentHash: r.documentHash,
  }));
}

export async function revokeEnvelope(args: {
  organizationId: string;
  actorUserId: string | null;
  envelopeId: string;
  /** When given, the envelope must belong to this subject (contract group / commitment id). */
  subjectId?: string;
}): Promise<{ ok: true } | Fail> {
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const [row] = await db
    .update(esignEnvelopes)
    .set({ status: "revoked", voidedReason: "Revoked by sender", updatedAt: new Date() })
    .where(
      and(
        eq(esignEnvelopes.id, args.envelopeId),
        eq(esignEnvelopes.organizationId, args.organizationId),
        args.subjectId ? eq(esignEnvelopes.subjectId, args.subjectId) : undefined,
        inArray(esignEnvelopes.status, LIVE_STATUSES),
      ),
    )
    .returning();
  if (!row) return { ok: false, error: "Envelope not found or already finished." };
  await logEvent(db, row, "revoked", null, { by: args.actorUserId });
  await audit(row, "esign.envelope.revoked", args.actorUserId, null, {
    contractGroupId: row.contractGroupId,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
  });
  return { ok: true };
}

export interface EnvelopeListItem {
  id: string;
  status: string;
  signerName: string;
  signerEmail: string;
  sentAt: Date;
  signedAt: Date | null;
  tokenExpiresAt: Date;
  documentHash: string;
}

export async function listEnvelopes(
  organizationId: string,
  contractGroupId: string,
): Promise<EnvelopeListItem[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(esignEnvelopes)
    .where(
      and(
        eq(esignEnvelopes.organizationId, organizationId),
        eq(esignEnvelopes.contractGroupId, contractGroupId),
      ),
    )
    .orderBy(desc(esignEnvelopes.sentAt));
  const now = new Date();
  return rows.map((r) => ({
    id: r.id,
    status: effectiveStatus(r, now),
    signerName: r.signerName,
    signerEmail: r.signerEmail,
    sentAt: r.sentAt,
    signedAt: r.signedAt,
    tokenExpiresAt: r.tokenExpiresAt,
    documentHash: r.documentHash,
  }));
}

export interface EvidenceBundle {
  envelope: EsignEnvelope;
  status: string;
  events: EsignEvent[];
  /** Hash of the contract terms as they are in the database right now. */
  currentHash: string | null;
  documentUnchanged: boolean;
}

export async function getEvidence(
  organizationId: string,
  envelopeId: string,
): Promise<EvidenceBundle | null> {
  const db = getDb();
  if (!db) return null;
  const [envelope] = await db
    .select()
    .from(esignEnvelopes)
    .where(and(eq(esignEnvelopes.id, envelopeId), eq(esignEnvelopes.organizationId, organizationId)))
    .limit(1);
  if (!envelope) return null;
  const events = await db
    .select()
    .from(esignEvents)
    .where(and(eq(esignEvents.envelopeId, envelopeId), eq(esignEvents.organizationId, organizationId)))
    .orderBy(asc(esignEvents.createdAt));
  const lc = await liveCheck(db, envelope);
  return {
    envelope,
    status: effectiveStatus(envelope, new Date()),
    events,
    currentHash: lc.hash,
    documentUnchanged: lc.hash === envelope.documentHash,
  };
}

// ---- signer (token) side ----------------------------------------------------------------

/**
 * How a signer addresses their envelope: the secret emailed link token, or —
 * for a logged-in buyer in the portal — the envelope id plus the org. The
 * `{envelopeId}` form carries NO authority of its own: only the buyer-portal
 * actions build it, after proving the envelope belongs to the session's buyer.
 * OTP + typed name + consent are required either way.
 */
export type EnvelopeRef = string | { envelopeId: string; organizationId: string };

const viaOf = (ref: EnvelopeRef): "link" | "portal" => (typeof ref === "string" ? "link" : "portal");

async function findByToken(w: Writer, ref: EnvelopeRef): Promise<EsignEnvelope | null> {
  if (typeof ref !== "string") {
    const [r] = await w
      .select()
      .from(esignEnvelopes)
      .where(and(eq(esignEnvelopes.id, ref.envelopeId), eq(esignEnvelopes.organizationId, ref.organizationId)))
      .limit(1);
    return r ?? null;
  }
  const token = ref;
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
  const [row] = await w
    .select()
    .from(esignEnvelopes)
    .where(eq(esignEnvelopes.tokenHash, hashToken(token)))
    .limit(1);
  return row ?? null;
}

/** Why a live-only step is refused; null when the envelope is still usable. */
function refusal(e: EsignEnvelope, now: Date): Fail | null {
  const st = effectiveStatus(e, now);
  if (st === "signed") return { ok: false, code: "signed", error: "This document has already been signed." };
  if (st === "revoked") return { ok: false, code: "revoked", error: "This signing link was withdrawn by the sender." };
  if (st === "superseded")
    return {
      ok: false,
      code: "superseded",
      error: `The ${noun(e)} changed after it was sent. Ask the sender for a new link.`,
    };
  if (st === "expired") return { ok: false, code: "expired", error: "This signing link has expired. Ask the sender for a new one." };
  return null;
}

/** Voids the envelope when the live contract terms no longer match the frozen hash. */
async function voidIfDocumentChanged(
  w: Writer,
  e: EsignEnvelope,
  ctx: RequestCtx | null,
): Promise<Fail | null> {
  const lc = await liveCheck(w, e);
  if (lc.ok) return null;
  const reason = lc.reason;
  const [voided] = await w
    .update(esignEnvelopes)
    .set({ status: "superseded", voidedReason: reason, updatedAt: new Date() })
    .where(and(eq(esignEnvelopes.id, e.id), inArray(esignEnvelopes.status, LIVE_STATUSES)))
    .returning({ id: esignEnvelopes.id });
  if (voided) {
    await logEvent(w, e, "voided", ctx, { reason, frozenHash: e.documentHash, currentHash: lc.hash });
    await audit(e, "esign.envelope.voided", null, ctx, { reason, frozenHash: e.documentHash });
  }
  return {
    ok: false,
    code: "superseded",
    error: `The ${noun(e)} changed after it was sent, so it cannot be signed. Ask the sender for a new link.`,
  };
}

export interface SignerView {
  status: string;
  documentTitle: string;
  documentHash: string;
  snapshot: ContractSnapshot | InvestorCommitmentSnapshot;
  /** 'contract_group' (buyer) | 'investor_commitment'. */
  subjectType: string;
  signerEmailMasked: string;
  expectedName: string;
  expiresAt: Date;
  otpSent: boolean;
  otpVerified: boolean;
  signedAt: Date | null;
  consentText: string;
  otpMaxAttempts: number;
  otpTtlMinutes: number;
  /** Channels the one-time code can be sent on for this envelope right now. */
  otpChannels: OtpChannelOption[];
}

export async function viewByToken(
  token: EnvelopeRef,
  ctx: RequestCtx,
): Promise<{ ok: true; view: SignerView } | Fail> {
  const db = getDb();
  if (!db) return { ok: false, error: "Not available." };
  const e = await findByToken(db, token);
  if (!e) return { ok: false, code: "not_found", error: "This signing link is not valid." };
  const now = new Date();
  const channels = await getBuyerEsignProvider()
    .availableOtpChannels({
      organizationId: e.organizationId,
      contractGroupId: e.contractGroupId,
      investorId: e.investorId,
      signerEmail: e.signerEmail,
    })
    .catch(() => [{ channel: "email" as const, hint: maskEmail(e.signerEmail) }]);
  const base = (status: string, row: EsignEnvelope): SignerView => ({
    status,
    documentTitle: row.documentTitle,
    documentHash: row.documentHash,
    snapshot: row.documentSnapshot as ContractSnapshot | InvestorCommitmentSnapshot,
    subjectType: row.subjectType,
    signerEmailMasked: maskEmail(row.signerEmail),
    expectedName: row.signerName,
    expiresAt: row.tokenExpiresAt,
    otpSent: row.otpSentCount > 0 && !!row.otpHash,
    otpVerified: !!row.otpVerifiedAt,
    signedAt: row.signedAt,
    consentText: consentTextFor(row.subjectType),
    otpMaxAttempts: ESIGN_OTP_MAX_ATTEMPTS,
    otpTtlMinutes: ESIGN_OTP_TTL_MINUTES,
    otpChannels: channels,
  });
  const st = effectiveStatus(e, now);
  if (st === "signed") return { ok: true, view: base(st, e) };
  const r = refusal(e, now);
  if (r) return r;
  const changed = await voidIfDocumentChanged(db, e, ctx);
  if (changed) return changed;

  let row = e;
  if (!e.firstViewedAt) {
    const [upd] = await db
      .update(esignEnvelopes)
      .set({
        firstViewedAt: now,
        status: e.status === "sent" ? "viewed" : e.status,
        updatedAt: now,
      })
      .where(and(eq(esignEnvelopes.id, e.id), sql`${esignEnvelopes.firstViewedAt} IS NULL`))
      .returning();
    if (upd) {
      row = upd;
      await logEvent(db, e, "viewed", ctx, { via: viaOf(token) });
      await audit(e, "esign.envelope.viewed", null, ctx, { documentHash: e.documentHash, via: viaOf(token) });
    }
  }
  return { ok: true, view: base(effectiveStatus(row, now), row) };
}

export type OtpSendResult =
  | { ok: true; delivery: DeliveryOutcome; to: string; channel: OtpChannel; expiresMinutes: number }
  | (Fail & { retryInSeconds?: number });

export async function requestOtp(
  token: EnvelopeRef,
  ctx: RequestCtx,
  channel: OtpChannel = "email",
): Promise<OtpSendResult> {
  const db = getDb();
  if (!db) return { ok: false, error: "Not available." };
  const e = await findByToken(db, token);
  if (!e) return { ok: false, code: "not_found", error: "This signing link is not valid." };
  const now = new Date();
  const r = refusal(e, now);
  if (r) return r;
  const changed = await voidIfDocumentChanged(db, e, ctx);
  if (changed) return changed;
  const gate = canSendOtp(e.otpSentCount, e.otpLastSentAt, now);
  if (!gate.ok) {
    return gate.reason === "limit"
      ? { ok: false, code: "limit", error: "Too many codes requested. Ask the sender for a new link." }
      : {
          ok: false,
          code: "cooldown",
          retryInSeconds: gate.retryInSeconds,
          error: `Please wait ${gate.retryInSeconds}s before requesting another code.`,
        };
  }
  const provider = getBuyerEsignProvider();
  if (channel !== "email") {
    const avail = await provider.availableOtpChannels({
      organizationId: e.organizationId,
      contractGroupId: e.contractGroupId,
      investorId: e.investorId,
      signerEmail: e.signerEmail,
    });
    if (!avail.some((c) => c.channel === channel)) {
      return { ok: false, code: "channel_unavailable", error: "That delivery channel is not available. Use email instead." };
    }
  }
  const code = generateOtp();
  const salt = generateSalt();
  // Claim the send slot atomically (guards double-click / parallel requests).
  const [claimed] = await db
    .update(esignEnvelopes)
    .set({
      otpHash: hashOtp(code, salt, e.id),
      otpSalt: salt,
      otpExpiresAt: otpExpiry(now),
      otpAttempts: 0,
      otpSentCount: e.otpSentCount + 1,
      otpChannel: channel,
      otpLastSentAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(esignEnvelopes.id, e.id),
        eq(esignEnvelopes.otpSentCount, e.otpSentCount),
        inArray(esignEnvelopes.status, LIVE_STATUSES),
      ),
    )
    .returning({ id: esignEnvelopes.id });
  if (!claimed) return { ok: false, code: "busy", error: "A code was just requested. Please try again in a moment." };
  const delivery = await provider.sendOtp({
    organizationId: e.organizationId,
    envelopeId: e.id,
    toEmail: e.signerEmail,
    toName: e.signerName,
    code,
    expiresMinutes: ESIGN_OTP_TTL_MINUTES,
    documentTitle: e.documentTitle,
    channel,
    contractGroupId: e.contractGroupId,
    investorId: e.investorId,
  });
  const via = viaOf(token);
  await logEvent(db, e, "otp_sent", ctx, { channel, to: maskEmail(e.signerEmail), delivery: delivery.status, via });
  await audit(e, "esign.otp.sent", null, ctx, { channel, delivery: delivery.status, via });
  const options = await provider
    .availableOtpChannels({
      organizationId: e.organizationId,
      contractGroupId: e.contractGroupId,
      investorId: e.investorId,
      signerEmail: e.signerEmail,
    })
    .catch(() => []);
  const to = options.find((o) => o.channel === channel)?.hint ?? maskEmail(e.signerEmail);
  return { ok: true, delivery, to, channel, expiresMinutes: ESIGN_OTP_TTL_MINUTES };
}

export type OtpVerifyResult = { ok: true } | (Fail & { attemptsLeft?: number });

export async function verifyOtp(token: EnvelopeRef, submitted: string, ctx: RequestCtx): Promise<OtpVerifyResult> {
  const db = getDb();
  if (!db) return { ok: false, error: "Not available." };
  const e = await findByToken(db, token);
  if (!e) return { ok: false, code: "not_found", error: "This signing link is not valid." };
  const now = new Date();
  const r = refusal(e, now);
  if (r) return r;
  const changed = await voidIfDocumentChanged(db, e, ctx);
  if (changed) return changed;

  // Count the attempt BEFORE comparing so parallel guesses cannot exceed the limit.
  const [counted] = await db
    .update(esignEnvelopes)
    .set({ otpAttempts: sql`${esignEnvelopes.otpAttempts} + 1`, updatedAt: now })
    .where(
      and(
        eq(esignEnvelopes.id, e.id),
        sql`${esignEnvelopes.otpAttempts} < ${ESIGN_OTP_MAX_ATTEMPTS}`,
        inArray(esignEnvelopes.status, LIVE_STATUSES),
      ),
    )
    .returning();
  if (!counted) {
    await logEvent(db, e, "refused", ctx, { step: "otp_verify", reason: "locked" });
    return { ok: false, code: "locked", error: "Too many wrong codes. Ask the sender for a new link." };
  }
  const verdict = checkOtp(
    {
      otpHash: counted.otpHash,
      otpSalt: counted.otpSalt,
      otpExpiresAt: counted.otpExpiresAt,
      otpAttempts: counted.otpAttempts - 1,
    },
    submitted,
    e.id,
    now,
  );
  if (verdict.result !== "ok") {
    await logEvent(db, e, "otp_failed", ctx, { reason: verdict.result, attempt: counted.otpAttempts });
    await audit(e, "esign.otp.failed", null, ctx, { reason: verdict.result, attempt: counted.otpAttempts });
    if (verdict.result === "no_code") return { ok: false, code: "no_code", error: "Request a code first." };
    if (verdict.result === "expired")
      return { ok: false, code: "otp_expired", error: "That code has expired. Request a new one." };
    if (verdict.result === "locked")
      return { ok: false, code: "locked", error: "Too many wrong codes. Ask the sender for a new link." };
    const left = verdict.attemptsLeft;
    return {
      ok: false,
      code: left === 0 ? "locked" : "wrong_code",
      attemptsLeft: left,
      error:
        left === 0
          ? "Too many wrong codes. Ask the sender for a new link."
          : `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} left.`,
    };
  }
  const [ok] = await db
    .update(esignEnvelopes)
    .set({ status: "otp_verified", otpVerifiedAt: now, otpHash: null, otpSalt: null, otpExpiresAt: null, updatedAt: now })
    .where(and(eq(esignEnvelopes.id, e.id), inArray(esignEnvelopes.status, LIVE_STATUSES)))
    .returning({ id: esignEnvelopes.id });
  if (!ok) return { ok: false, code: "busy", error: "Could not verify the code. Please try again." };
  await logEvent(db, e, "otp_verified", ctx, { channel: counted.otpChannel });
  await audit(e, "esign.otp.verified", null, ctx, { channel: counted.otpChannel });
  return { ok: true };
}

export type SignResult =
  | { ok: true; signedAt: Date; documentHash: string }
  | Fail;

export async function signByToken(
  token: EnvelopeRef,
  input: { typedName: string; consent: boolean },
  ctx: RequestCtx,
): Promise<SignResult> {
  const db = getDb();
  if (!db) return { ok: false, error: "Not available." };
  const typed = normalizeSignerName(input.typedName ?? "");
  if (input.consent !== true) return { ok: false, code: "no_consent", error: "Please tick the consent box." };
  if (!isPlausibleSignerName(typed)) return { ok: false, code: "bad_name", error: "Type your full legal name." };
  const pre = await findByToken(db, token);
  if (!pre) return { ok: false, code: "not_found", error: "This signing link is not valid." };

  const outcome = await db.transaction(async (tx) => {
    // Lock the envelope row so concurrent sign attempts serialise (single use).
    const locked = await tx.execute(
      sql`SELECT id FROM esign_envelopes WHERE id = ${pre.id} AND organization_id = ${pre.organizationId} FOR UPDATE`,
    );
    void locked;
    const [e] = await tx
      .select()
      .from(esignEnvelopes)
      .where(and(eq(esignEnvelopes.id, pre.id), eq(esignEnvelopes.organizationId, pre.organizationId)))
      .limit(1);
    if (!e) return { fail: { ok: false, code: "not_found", error: "This signing link is not valid." } as Fail };
    const now = new Date();
    const r = refusal(e, now);
    if (r) return { fail: r };
    const gate = canSign(e, now);
    if (!gate.ok) {
      const error =
        gate.reason === "verification_stale"
          ? "Your code verification timed out. Request a new code."
          : "Verify the one-time code before signing.";
      return { fail: { ok: false, code: gate.reason, error } as Fail, refused: gate.reason };
    }
    const lc = await liveCheck(tx, e, { lock: isInvestorEnv(e) });
    if (!lc.ok) {
      return { stale: e, liveHash: lc.hash, groupStatus: lc.statusNow };
    }
    if (lc.kycBlock) {
      return {
        fail: {
          ok: false,
          code: "kyc",
          error: "Your identity verification (KYC) must be approved before you can sign.",
        } as Fail,
        refused: "kyc",
      };
    }
    if (isInvestorEnv(e)) {
      // Writes investor_commitment_signatures + capital_commitments.signed_at in
      // THIS transaction (same records the older typed-name flow produces).
      const applied = await applyInvestorEnvelopeSignature(
        tx,
        {
          id: e.id,
          organizationId: e.organizationId,
          investorId: e.investorId!,
          subjectId: e.subjectId!,
          documentHash: e.documentHash,
          documentSnapshot: e.documentSnapshot,
          signerEmail: e.signerEmail,
          provider: e.provider,
        },
        typed,
        ctx.ip,
        ctx.userAgent,
        now,
      );
      if (!applied.ok) return { fail: { ok: false, code: "unavailable", error: applied.error } as Fail };
    }
    const [signed] = await tx
      .update(esignEnvelopes)
      .set({
        status: "signed",
        signedAt: now,
        typedName: typed,
        consentText: consentTextFor(e.subjectType),
        signedIp: ctx.ip,
        signedUserAgent: ctx.userAgent,
        updatedAt: now,
      })
      .where(and(eq(esignEnvelopes.id, e.id), eq(esignEnvelopes.status, "otp_verified")))
      .returning();
    if (!signed) throw new Error("esign: could not record the signature (envelope changed concurrently)");
    await logEvent(tx, e, "signed", ctx, {
      typedName: typed,
      expectedName: e.signerName,
      nameMatchesExpected: typed.toLowerCase() === e.signerName.toLowerCase(),
      documentHash: e.documentHash,
      via: viaOf(token),
      otpChannel: e.otpChannel,
    });
    if (!isInvestorEnv(e) && e.contractGroupId) {
      // The buyer's signature is recorded; the group moves to partial_signed.
      // Child parts stay for the operator's counter-signature (existing flow).
      await tx
        .update(contractGroups)
        .set({
          status: "partial_signed",
          firstSignedAt: sql`COALESCE(${contractGroups.firstSignedAt}, ${now})`,
          updatedAt: now,
        })
        .where(
          and(
            eq(contractGroups.id, e.contractGroupId),
            eq(contractGroups.organizationId, e.organizationId),
            inArray(contractGroups.status, ["draft", "pending_signature"]),
          ),
        );
    }
    return { signed };
  });

  if ("stale" in outcome && outcome.stale) {
    const e = outcome.stale;
    const [v] = await db
      .update(esignEnvelopes)
      .set({
        status: "superseded",
        voidedReason: `${isInvestorEnv(e) ? "Commitment" : "Contract"} terms changed after sending`,
        updatedAt: new Date(),
      })
      .where(and(eq(esignEnvelopes.id, e.id), inArray(esignEnvelopes.status, LIVE_STATUSES)))
      .returning({ id: esignEnvelopes.id });
    if (v) {
      await logEvent(db, e, "voided", ctx, { frozenHash: e.documentHash, currentHash: outcome.liveHash });
      await audit(e, "esign.envelope.voided", null, ctx, {
        reason: "document_changed_before_sign",
        frozenHash: e.documentHash,
        currentHash: outcome.liveHash,
      });
    }
    return {
      ok: false,
      code: "superseded",
      error: `The ${noun(e)} changed after it was sent, so it cannot be signed. Ask the sender for a new link.`,
    };
  }
  if ("fail" in outcome && outcome.fail) {
    await logEvent(db, pre, "refused", ctx, { step: "sign", code: outcome.fail.code });
    return outcome.fail;
  }
  const signed = (outcome as { signed: EsignEnvelope }).signed;
  await audit(signed, "esign.envelope.signed", null, ctx, {
    contractGroupId: signed.contractGroupId,
    subjectType: signed.subjectType,
    subjectId: signed.subjectId,
    investorId: signed.investorId,
    documentHash: signed.documentHash,
    typedName: signed.typedName,
    method: "internal_otp_typed_name",
    via: viaOf(token),
    provider: signed.provider,
  });
  return { ok: true, signedAt: signed.signedAt ?? new Date(), documentHash: signed.documentHash };
}
