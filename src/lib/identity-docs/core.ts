import "server-only";

/**
 * Shared identity-document core (buyer / investor / guest).
 *
 * Every function takes EXPLICIT ids (organizationId, subjectId, ...) and does
 * no cookie/session work: the callers (portal actions, staff actions, the
 * retention job) decide who the actor is and where the org comes from. This is
 * NOT a "use server" module, so none of these functions is a public RPC.
 * Every query is org-scoped; subject ownership is re-verified on each call.
 *
 * Files: server-issued private-bucket paths only; staff view via short-lived
 * signed URLs; every view / decision / purge is audited. Document numbers are
 * never stored or logged in full (see maskDocumentNumber).
 */

import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, lt, ne, sql } from "drizzle-orm";
import { requireDb, rowsOf } from "@/lib/db/client";
import {
  identityDocuments,
  orgIdentityRetention,
} from "@/lib/db/schema/identity-documents";
import { documents } from "@/lib/db/schema/documents";
import { buyers } from "@/lib/db/schema/buyers";
import { investors } from "@/lib/db/schema/investor-capital";
import { bookings } from "@/lib/db/schema/bookings";
import { checkins } from "@/lib/db/schema/guest-stays";
import { recordAuditEvent } from "@/features/audit/services";
import {
  DEFAULT_RETENTION,
  IDENTITY_BUCKET,
  IDENTITY_SLOT_MAX,
  IDENTITY_UPLOAD_LABEL,
  IDENTITY_UPLOAD_MAX_BYTES,
  IDENTITY_UPLOAD_MIME_TYPES,
  ageCutoff,
  canStaffReview,
  effectiveStatus,
  guestIdReadiness,
  guestPurgeCutoff,
  identityExtension,
  identityPathPrefix,
  isIssuedIdentityPath,
  isoDay,
  validateIdentityMeta,
  validateReviewInput,
  type GuestIdReadiness,
  type IdentityMeta,
  type IdentityMetaInput,
  type IdentityStatus,
  type IdentitySubjectType,
  type RetentionPolicy,
} from "./rules";
import { getIdentityStorage, VIEW_URL_TTL_SECONDS, type IdentityStorage } from "./storage";

type Db = ReturnType<typeof requireDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type IdentityDbOrTx = Db | Tx;

export type CoreResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface IdentityActor {
  /** app_users.id of staff; null for portal/guest-driven events. */
  userId: string | null;
  /** Free label for audit metadata: 'buyer_portal' | 'investor_portal' | 'guest_stay' | 'staff' | 'system'. */
  channel: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface IdentityDocView {
  id: string;
  subjectType: IdentitySubjectType;
  subjectId: string;
  slot: number;
  docType: string;
  country: string | null;
  expiryDate: string | null;
  numberMasked: string | null;
  fileName: string | null;
  status: IdentityStatus;
  /** status with passed expiry folded in. */
  effectiveStatus: IdentityStatus;
  reviewReason: string | null;
  reviewedAt: Date | null;
  submittedAt: Date | null;
  createdAt: Date;
}

const SELECT_VIEW = {
  id: identityDocuments.id,
  subjectType: identityDocuments.subjectType,
  subjectId: identityDocuments.subjectId,
  slot: identityDocuments.slot,
  docType: identityDocuments.docType,
  country: identityDocuments.country,
  expiryDate: identityDocuments.expiryDate,
  numberMasked: identityDocuments.numberMasked,
  fileName: identityDocuments.fileName,
  status: identityDocuments.status,
  reviewReason: identityDocuments.reviewReason,
  reviewedAt: identityDocuments.reviewedAt,
  submittedAt: identityDocuments.submittedAt,
  createdAt: identityDocuments.createdAt,
} as const;

function toView(r: {
  id: string;
  subjectType: string;
  subjectId: string;
  slot: number;
  docType: string;
  country: string | null;
  expiryDate: string | null;
  numberMasked: string | null;
  fileName: string | null;
  status: string;
  reviewReason: string | null;
  reviewedAt: Date | null;
  submittedAt: Date | null;
  createdAt: Date;
}): IdentityDocView {
  const status = r.status as IdentityStatus;
  return {
    ...r,
    subjectType: r.subjectType as IdentitySubjectType,
    status,
    effectiveStatus: effectiveStatus(status, r.expiryDate, isoDay(new Date())),
  };
}

// ── subjects ─────────────────────────────────────────────────────────────

export interface SubjectInfo {
  type: IdentitySubjectType;
  id: string;
  /** guest: adults on the booking (>=1); others: 1. */
  adults: number;
  /** guest: checkout date (YYYY-MM-DD). */
  checkOut: string | null;
}

/** Verifies the subject belongs to the org; a foreign/unknown id reads as null. */
export async function loadSubject(
  db: IdentityDbOrTx,
  organizationId: string,
  type: IdentitySubjectType,
  id: string,
): Promise<SubjectInfo | null> {
  if (type === "buyer") {
    const [r] = await db
      .select({ id: buyers.id })
      .from(buyers)
      .where(and(eq(buyers.id, id), eq(buyers.organizationId, organizationId)))
      .limit(1);
    return r ? { type, id: r.id, adults: 1, checkOut: null } : null;
  }
  if (type === "investor") {
    const [r] = await db
      .select({ id: investors.id })
      .from(investors)
      .where(and(eq(investors.id, id), eq(investors.organizationId, organizationId)))
      .limit(1);
    return r ? { type, id: r.id, adults: 1, checkOut: null } : null;
  }
  const [r] = await db
    .select({ id: bookings.id, adults: bookings.adults, checkOut: bookings.checkOut })
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.organizationId, organizationId)))
    .limit(1);
  return r
    ? {
        type,
        id: r.id,
        adults: Math.max(1, Math.min(IDENTITY_SLOT_MAX, r.adults ?? 1)),
        checkOut: String(r.checkOut),
      }
    : null;
}

function slotAllowed(subject: SubjectInfo, slot: number): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot >= IDENTITY_SLOT_MAX) return false;
  if (subject.type === "guest") return slot < subject.adults;
  return slot === 0 || slot === 1;
}

// ── upload: request + complete ───────────────────────────────────────────

export interface UploadRequestInput {
  organizationId: string;
  subjectType: IdentitySubjectType;
  subjectId: string;
  slot: number;
  mimeType: string;
  sizeBytes: number;
  meta: IdentityMetaInput;
}

export async function requestIdentityUploadCore(
  db: IdentityDbOrTx,
  input: UploadRequestInput,
  storage: IdentityStorage = getIdentityStorage(),
): Promise<CoreResult<{ signedUrl: string; path: string }>> {
  const subject = await loadSubject(db, input.organizationId, input.subjectType, input.subjectId);
  if (!subject) return { ok: false, error: "Not found." };
  if (!slotAllowed(subject, input.slot)) return { ok: false, error: "Invalid document slot." };
  const meta = validateIdentityMeta(input.meta, { subject: input.subjectType, slot: input.slot });
  if (!meta.ok) return meta;
  if (!IDENTITY_UPLOAD_MIME_TYPES.includes(input.mimeType)) {
    return { ok: false, error: `Unsupported file type. Allowed: ${IDENTITY_UPLOAD_LABEL}.` };
  }
  if (!(input.sizeBytes > 0) || input.sizeBytes > IDENTITY_UPLOAD_MAX_BYTES) {
    return { ok: false, error: "File is too large - the limit is 10 MB." };
  }
  if (!storage.configured) {
    return { ok: false, error: "Secure file storage is not configured yet, so documents cannot be uploaded." };
  }
  const path = `${identityPathPrefix(input.organizationId, input.subjectType, input.subjectId)}${randomUUID()}.${identityExtension(input.mimeType)}`;
  const signed = await storage.createSignedUpload(path);
  if (!signed) return { ok: false, error: "Could not start the upload. Try again." };
  return { ok: true, signedUrl: signed.signedUrl, path };
}

export interface UploadCompleteInput extends UploadRequestInput {
  path: string;
  fileName: string;
  uploadedBy: string | null;
  /** buyer/investor stay 'uploaded' until submit; guests go straight to 'submitted'. */
  initialStatus: "uploaded" | "submitted";
  sourceDocumentId?: string | null;
  actor: IdentityActor;
}

/** The slice of the insert that does not need the subject re-check (used inside caller txs). */
async function insertReplacingLive(
  tx: IdentityDbOrTx,
  input: UploadCompleteInput,
  meta: IdentityMeta,
): Promise<{ id: string; replacedPaths: string[] }> {
  const now = new Date();
  const old = await tx
    .update(identityDocuments)
    .set({ status: "purged", purgedAt: now, purgeReason: "replaced", updatedAt: now })
    .where(
      and(
        eq(identityDocuments.organizationId, input.organizationId),
        eq(identityDocuments.subjectType, input.subjectType),
        eq(identityDocuments.subjectId, input.subjectId),
        eq(identityDocuments.slot, input.slot),
        ne(identityDocuments.status, "purged"),
      ),
    )
    .returning({ path: identityDocuments.storagePath });
  const [row] = await tx
    .insert(identityDocuments)
    .values({
      organizationId: input.organizationId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      slot: input.slot,
      docType: meta.docType,
      country: meta.country,
      expiryDate: meta.expiryDate,
      numberMasked: meta.numberMasked,
      storageBucket: IDENTITY_BUCKET,
      storagePath: input.path,
      fileName: input.fileName.slice(0, 255),
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      status: input.initialStatus,
      submittedAt: input.initialStatus === "submitted" ? now : null,
      sourceDocumentId: input.sourceDocumentId ?? null,
      uploadedBy: input.uploadedBy,
    })
    .returning({ id: identityDocuments.id });
  return { id: row!.id, replacedPaths: old.map((o) => o.path).filter((p) => p !== input.path) };
}

export async function completeIdentityUploadCore(
  db: Db,
  input: UploadCompleteInput,
  storage: IdentityStorage = getIdentityStorage(),
): Promise<CoreResult<{ id: string }>> {
  const subject = await loadSubject(db, input.organizationId, input.subjectType, input.subjectId);
  if (!subject) return { ok: false, error: "Not found." };
  if (!slotAllowed(subject, input.slot)) return { ok: false, error: "Invalid document slot." };
  if (!isIssuedIdentityPath(input.path, input.organizationId, input.subjectType, input.subjectId)) {
    return { ok: false, error: "Upload not recognised." };
  }
  if (!IDENTITY_UPLOAD_MIME_TYPES.includes(input.mimeType) || input.sizeBytes > IDENTITY_UPLOAD_MAX_BYTES) {
    return { ok: false, error: "Upload not recognised." };
  }
  const meta = validateIdentityMeta(input.meta, { subject: input.subjectType, slot: input.slot });
  if (!meta.ok) return meta;
  // Idempotent: the same issued path completing twice returns the same row.
  const [dup] = await db
    .select({ id: identityDocuments.id })
    .from(identityDocuments)
    .where(
      and(
        eq(identityDocuments.organizationId, input.organizationId),
        eq(identityDocuments.storagePath, input.path),
      ),
    )
    .limit(1);
  if (dup) return { ok: true, id: dup.id };
  if (!(await storage.exists(input.path))) {
    return { ok: false, error: "The file did not reach storage. Upload it again." };
  }
  const res = await db.transaction(async (tx) => {
    const r = await insertReplacingLive(tx, input, meta.meta);
    await recordAuditEvent(
      {
        actorUserId: input.actor.userId,
        organizationId: input.organizationId,
        action: "identity_document.uploaded",
        entityType: "identity_document",
        entityId: r.id,
        metadata: {
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          slot: input.slot,
          docType: meta.meta.docType,
          country: meta.meta.country,
          numberMasked: meta.meta.numberMasked,
          channel: input.actor.channel,
        },
        ipAddress: input.actor.ipAddress ?? null,
        userAgent: input.actor.userAgent ?? null,
      },
      { tx },
    );
    return r;
  });
  if (res.replacedPaths.length > 0) await storage.remove(res.replacedPaths).catch(() => undefined);
  return { ok: true, id: res.id };
}

/**
 * Used by the investor KYC core INSIDE its own transaction: registers the
 * identity row for a freshly staged KYC document and returns the storage paths
 * of any replaced rows (the caller removes them after commit).
 */
export async function registerStagedIdentityDocTx(
  tx: IdentityDbOrTx,
  input: Omit<UploadCompleteInput, "initialStatus" | "actor"> & { actor?: IdentityActor },
): Promise<CoreResult<{ id: string; replacedPaths: string[] }>> {
  const meta = validateIdentityMeta(input.meta, { subject: input.subjectType, slot: input.slot });
  if (!meta.ok) return meta;
  const r = await insertReplacingLive(
    tx,
    { ...input, initialStatus: "uploaded", actor: input.actor ?? { userId: null, channel: "investor_portal" } },
    meta.meta,
  );
  return { ok: true, ...r };
}

/** Marks a subject's live slot purged (investor removed a staged doc). Returns removed paths. */
export async function purgeSlotTx(
  tx: IdentityDbOrTx,
  organizationId: string,
  subjectType: IdentitySubjectType,
  subjectId: string,
  slot: number,
  reason: string,
): Promise<string[]> {
  const now = new Date();
  const rows = await tx
    .update(identityDocuments)
    .set({ status: "purged", purgedAt: now, purgeReason: reason, updatedAt: now })
    .where(
      and(
        eq(identityDocuments.organizationId, organizationId),
        eq(identityDocuments.subjectType, subjectType),
        eq(identityDocuments.subjectId, subjectId),
        eq(identityDocuments.slot, slot),
        ne(identityDocuments.status, "purged"),
      ),
    )
    .returning({ path: identityDocuments.storagePath });
  return rows.map((r) => r.path);
}

export async function removeObjectsBestEffort(
  paths: string[],
  storage: IdentityStorage = getIdentityStorage(),
): Promise<void> {
  if (paths.length === 0 || !storage.configured) return;
  await storage.remove(paths).catch(() => undefined);
}

/** uploaded -> submitted for every live doc of the subject. Returns how many flipped. */
export async function submitSubjectDocsTx(
  tx: IdentityDbOrTx,
  organizationId: string,
  subjectType: IdentitySubjectType,
  subjectId: string,
): Promise<number> {
  const now = new Date();
  const rows = await tx
    .update(identityDocuments)
    .set({ status: "submitted", submittedAt: now, reviewedAt: null, reviewedBy: null, reviewReason: null, updatedAt: now })
    .where(
      and(
        eq(identityDocuments.organizationId, organizationId),
        eq(identityDocuments.subjectType, subjectType),
        eq(identityDocuments.subjectId, subjectId),
        // a rejected doc is only re-submitted once replaced (a fresh 'uploaded' row)
        eq(identityDocuments.status, "uploaded"),
      ),
    )
    .returning({ id: identityDocuments.id });
  return rows.length;
}

/** Investor KYC decision mirrored onto the investor's identity rows (reuses its states). */
export async function mirrorInvestorKycDecisionTx(
  tx: IdentityDbOrTx,
  input: {
    organizationId: string;
    investorId: string;
    decision: "approve" | "reject";
    reason: string | null;
    actorUserId: string | null;
  },
): Promise<number> {
  const now = new Date();
  const rows = await tx
    .update(identityDocuments)
    .set({
      status: input.decision === "approve" ? "verified" : "rejected",
      reviewedAt: now,
      reviewedBy: input.actorUserId,
      reviewReason: input.decision === "reject" ? input.reason : null,
      updatedAt: now,
    })
    .where(
      and(
        eq(identityDocuments.organizationId, input.organizationId),
        eq(identityDocuments.subjectType, "investor"),
        eq(identityDocuments.subjectId, input.investorId),
        eq(identityDocuments.status, "submitted"),
      ),
    )
    .returning({ id: identityDocuments.id });
  return rows.length;
}

// ── reads ────────────────────────────────────────────────────────────────

export async function listIdentityDocs(
  db: IdentityDbOrTx,
  organizationId: string,
  subjectType: IdentitySubjectType,
  subjectId: string,
): Promise<IdentityDocView[]> {
  const rows = await db
    .select(SELECT_VIEW)
    .from(identityDocuments)
    .where(
      and(
        eq(identityDocuments.organizationId, organizationId),
        eq(identityDocuments.subjectType, subjectType),
        eq(identityDocuments.subjectId, subjectId),
        ne(identityDocuments.status, "purged"),
      ),
    )
    .orderBy(identityDocuments.slot);
  return rows.map(toView);
}

/** bookingId -> readiness, for the Front office arrivals board. Org-scoped via bookings. */
export async function guestIdReadinessForBookings(
  db: IdentityDbOrTx,
  organizationId: string,
  bookingIds: string[],
): Promise<Record<string, GuestIdReadiness>> {
  if (bookingIds.length === 0) return {};
  const bks = await db
    .select({ id: bookings.id, adults: bookings.adults })
    .from(bookings)
    .where(and(eq(bookings.organizationId, organizationId), inArray(bookings.id, bookingIds)));
  const docs = await db
    .select({
      subjectId: identityDocuments.subjectId,
      slot: identityDocuments.slot,
      status: identityDocuments.status,
      expiryDate: identityDocuments.expiryDate,
    })
    .from(identityDocuments)
    .where(
      and(
        eq(identityDocuments.organizationId, organizationId),
        eq(identityDocuments.subjectType, "guest"),
        inArray(identityDocuments.subjectId, bks.map((b) => b.id)),
        ne(identityDocuments.status, "purged"),
      ),
    );
  const today = isoDay(new Date());
  const out: Record<string, GuestIdReadiness> = {};
  for (const b of bks) {
    out[b.id] = guestIdReadiness(
      b.adults,
      docs
        .filter((d) => d.subjectId === b.id)
        .map((d) => ({ slot: d.slot, status: d.status as IdentityStatus, expiryDate: d.expiryDate })),
      today,
    );
  }
  return out;
}

/** passport_uploaded on the check-in mirrors "every adult has an ID on file". */
export async function syncGuestPassportFlag(
  db: IdentityDbOrTx,
  organizationId: string,
  bookingId: string,
): Promise<boolean> {
  const map = await guestIdReadinessForBookings(db, organizationId, [bookingId]);
  const r = map[bookingId];
  if (!r) return false;
  const all = r.uploaded >= r.required;
  await db
    .update(checkins)
    .set({ passportUploaded: all, updatedAt: new Date() })
    .where(
      and(
        eq(checkins.bookingId, bookingId),
        sql`exists (select 1 from ${bookings} b where b.id = ${checkins.bookingId} and b.organization_id = ${organizationId})`,
      ),
    );
  return all;
}

// ── staff: view / review / purge ─────────────────────────────────────────

interface LiveDoc {
  id: string;
  subjectType: IdentitySubjectType;
  subjectId: string;
  slot: number;
  docType: string;
  numberMasked: string | null;
  storagePath: string;
  status: IdentityStatus;
  expiryDate: string | null;
}

async function loadLiveDoc(
  db: IdentityDbOrTx,
  organizationId: string,
  documentId: string,
): Promise<LiveDoc | null> {
  const [r] = await db
    .select({
      id: identityDocuments.id,
      subjectType: identityDocuments.subjectType,
      subjectId: identityDocuments.subjectId,
      slot: identityDocuments.slot,
      docType: identityDocuments.docType,
      numberMasked: identityDocuments.numberMasked,
      storagePath: identityDocuments.storagePath,
      status: identityDocuments.status,
      expiryDate: identityDocuments.expiryDate,
    })
    .from(identityDocuments)
    .where(
      and(
        eq(identityDocuments.id, documentId),
        eq(identityDocuments.organizationId, organizationId),
        ne(identityDocuments.status, "purged"),
      ),
    )
    .limit(1);
  return r ? ({ ...r, subjectType: r.subjectType as IdentitySubjectType, status: r.status as IdentityStatus }) : null;
}

/** Subject of a live doc in this org (for per-subject permission checks); null = not found. */
export async function getIdentityDocSubject(
  db: IdentityDbOrTx,
  organizationId: string,
  documentId: string,
): Promise<{ subjectType: IdentitySubjectType; subjectId: string } | null> {
  const d = await loadLiveDoc(db, organizationId, documentId);
  return d ? { subjectType: d.subjectType, subjectId: d.subjectId } : null;
}

/**
 * Short-lived signed view URL for STAFF. The view is audited (who, which
 * document, which subject) before the URL is handed out.
 */
export async function viewIdentityDocCore(
  db: Db,
  input: { organizationId: string; documentId: string; actor: IdentityActor },
  storage: IdentityStorage = getIdentityStorage(),
): Promise<CoreResult<{ url: string; expiresInSeconds: number }>> {
  const doc = await loadLiveDoc(db, input.organizationId, input.documentId);
  if (!doc) return { ok: false, error: "Document not found." };
  if (!storage.configured) return { ok: false, error: "Secure file storage is not configured." };
  const url = await storage.createSignedView(doc.storagePath, VIEW_URL_TTL_SECONDS);
  if (!url) return { ok: false, error: "Could not open the file." };
  await recordAuditEvent({
    actorUserId: input.actor.userId,
    organizationId: input.organizationId,
    action: "identity_document.viewed",
    entityType: "identity_document",
    entityId: doc.id,
    metadata: {
      subjectType: doc.subjectType,
      subjectId: doc.subjectId,
      slot: doc.slot,
      docType: doc.docType,
      numberMasked: doc.numberMasked,
      ttlSeconds: VIEW_URL_TTL_SECONDS,
    },
    ipAddress: input.actor.ipAddress ?? null,
    userAgent: input.actor.userAgent ?? null,
  });
  return { ok: true, url, expiresInSeconds: VIEW_URL_TTL_SECONDS };
}

export async function reviewIdentityDocCore(
  db: Db,
  input: {
    organizationId: string;
    documentId: string;
    decision: string;
    reason?: string | null;
    actor: IdentityActor;
  },
): Promise<CoreResult> {
  const v = validateReviewInput(input.decision, input.reason);
  if (!v.ok) return v;
  const doc = await loadLiveDoc(db, input.organizationId, input.documentId);
  if (!doc) return { ok: false, error: "Document not found." };
  if (doc.subjectType === "investor") {
    return {
      ok: false,
      error: "Investor documents are reviewed through the investor KYC review (Approve / Reject KYC).",
    };
  }
  if (!canStaffReview(doc.status)) {
    return { ok: false, error: "Only a submitted document can be reviewed." };
  }
  const today = isoDay(new Date());
  if (v.decision === "verify" && doc.expiryDate && doc.expiryDate < today) {
    return { ok: false, error: "This document has expired - it cannot be verified." };
  }
  return db.transaction(async (tx): Promise<CoreResult> => {
    const now = new Date();
    const next: IdentityStatus = v.decision === "verify" ? "verified" : "rejected";
    // Status guard in the WHERE: two concurrent reviewers cannot both win.
    const updated = await tx
      .update(identityDocuments)
      .set({ status: next, reviewedAt: now, reviewedBy: input.actor.userId, reviewReason: v.reason, updatedAt: now })
      .where(
        and(
          eq(identityDocuments.id, doc.id),
          eq(identityDocuments.organizationId, input.organizationId),
          eq(identityDocuments.status, "submitted"),
        ),
      )
      .returning({ id: identityDocuments.id });
    if (updated.length === 0) return { ok: false, error: "This document was just reviewed by someone else." };
    if (doc.subjectType === "buyer" && doc.slot === 0) {
      // Buyer ID decision drives the buyer's KYC state (the Dev OS KYC control stays for manual override).
      await tx
        .update(buyers)
        .set(
          v.decision === "verify"
            ? { kycStatus: "verified", kycCompletedAt: now, updatedAt: now }
            : { kycStatus: "rejected", updatedAt: now },
        )
        .where(and(eq(buyers.id, doc.subjectId), eq(buyers.organizationId, input.organizationId)));
    }
    await recordAuditEvent(
      {
        actorUserId: input.actor.userId,
        organizationId: input.organizationId,
        action: v.decision === "verify" ? "identity_document.verified" : "identity_document.rejected",
        entityType: "identity_document",
        entityId: doc.id,
        before: { status: "submitted" },
        after: { status: next },
        metadata: {
          subjectType: doc.subjectType,
          subjectId: doc.subjectId,
          slot: doc.slot,
          docType: doc.docType,
          numberMasked: doc.numberMasked,
          reason: v.reason,
        },
        ipAddress: input.actor.ipAddress ?? null,
        userAgent: input.actor.userAgent ?? null,
      },
      { tx },
    );
    return { ok: true };
  });
}

export async function purgeIdentityDocCore(
  db: Db,
  input: {
    organizationId: string;
    documentId: string;
    reason: string;
    actor: IdentityActor;
  },
  storage: IdentityStorage = getIdentityStorage(),
): Promise<CoreResult> {
  const reason = (input.reason ?? "").trim();
  if (reason.length < 3) return { ok: false, error: "A reason is required." };
  const doc = await loadLiveDoc(db, input.organizationId, input.documentId);
  if (!doc) return { ok: false, error: "Document not found." };
  if (!storage.configured) {
    return { ok: false, error: "Secure file storage is not configured - the file cannot be deleted yet." };
  }
  const rm = await storage.remove([doc.storagePath]);
  if (!rm.ok) return { ok: false, error: "Could not delete the file from storage." };
  const now = new Date();
  const updated = await db
    .update(identityDocuments)
    .set({ status: "purged", purgedAt: now, purgeReason: reason.slice(0, 200), updatedAt: now })
    .where(
      and(
        eq(identityDocuments.id, doc.id),
        eq(identityDocuments.organizationId, input.organizationId),
        ne(identityDocuments.status, "purged"),
      ),
    )
    .returning({ id: identityDocuments.id });
  if (updated.length === 0) return { ok: true };
  await recordAuditEvent({
    actorUserId: input.actor.userId,
    organizationId: input.organizationId,
    action: "identity_document.purged",
    entityType: "identity_document",
    entityId: doc.id,
    metadata: { subjectType: doc.subjectType, subjectId: doc.subjectId, docType: doc.docType, reason },
    ipAddress: input.actor.ipAddress ?? null,
    userAgent: input.actor.userAgent ?? null,
  });
  return { ok: true };
}

// ── retention ────────────────────────────────────────────────────────────

export async function getRetentionPolicy(db: IdentityDbOrTx, organizationId: string): Promise<RetentionPolicy> {
  const [r] = await db
    .select()
    .from(orgIdentityRetention)
    .where(eq(orgIdentityRetention.organizationId, organizationId))
    .limit(1);
  if (!r) return { ...DEFAULT_RETENTION };
  return {
    guestDays: r.guestRetentionDays,
    buyerDays: r.buyerRetentionDays,
    investorDays: r.investorRetentionDays,
  };
}

export async function saveRetentionPolicy(
  db: Db,
  input: { organizationId: string; policy: RetentionPolicy; actorUserId: string | null },
): Promise<void> {
  const now = new Date();
  await db
    .insert(orgIdentityRetention)
    .values({
      organizationId: input.organizationId,
      guestRetentionDays: input.policy.guestDays,
      buyerRetentionDays: input.policy.buyerDays,
      investorRetentionDays: input.policy.investorDays,
      updatedBy: input.actorUserId,
    })
    .onConflictDoUpdate({
      target: orgIdentityRetention.organizationId,
      set: {
        guestRetentionDays: input.policy.guestDays,
        buyerRetentionDays: input.policy.buyerDays,
        investorRetentionDays: input.policy.investorDays,
        updatedBy: input.actorUserId,
        updatedAt: now,
      },
    });
  await recordAuditEvent({
    actorUserId: input.actorUserId,
    organizationId: input.organizationId,
    action: "identity_retention.updated",
    entityType: "organization",
    entityId: input.organizationId,
    after: input.policy as unknown as Record<string, unknown>,
  });
}

export interface RetentionRunResult {
  scanned: number;
  purged: number;
  failed: number;
  markedExpired: number;
  dryRun: boolean;
}

async function purgeGuestRegistrations(db: Db, organizationId: string, guestCut: string): Promise<void> {
  const gone = rowsOf<{ id: string }>(
    await db.execute(sql`
      update booking_guests g
         set id_number_encrypted = null, id_last4 = null, date_of_birth = null, registration_purged_at = now(), updated_at = now()
        from bookings b
       where b.id = g.booking_id and b.organization_id = g.organization_id
         and g.organization_id = ${organizationId} and g.registered_at is not null
         and (g.id_number_encrypted is not null or g.date_of_birth is not null)
         and b.check_out <= ${guestCut}::date
      returning g.id::text as id`),
  );
  if (gone.length === 0) return;
  await recordAuditEvent({
    actorUserId: null,
    organizationId,
    action: "guest_registration.purged",
    entityType: "organization",
    entityId: organizationId,
    metadata: { count: gone.length, reason: "retention" },
    ipAddress: null,
    userAgent: "system:identity-retention",
  });
}

/** Numbers read from desk ID scans go on the same day as the registration numbers. */
async function purgeScannedNumbers(db: Db, organizationId: string, guestCut: string): Promise<void> {
  const gone = rowsOf<{ id: string }>(
    await db.execute(sql`
      update guest_id_documents d
         set document_number = null, document_number_encrypted = null, document_number_last4 = null, raw = null, updated_at = now()
        from bookings b
       where b.id = d.booking_id and b.organization_id = ${organizationId}
         and (d.document_number is not null or d.document_number_encrypted is not null or d.raw is not null)
         and b.check_out <= ${guestCut}::date
      returning d.id::text as id`),
  );
  if (gone.length === 0) return;
  await recordAuditEvent({
    actorUserId: null,
    organizationId,
    action: "guest_id_number.purged",
    entityType: "organization",
    entityId: organizationId,
    metadata: { count: gone.length, reason: "retention" },
    ipAddress: null,
    userAgent: "system:identity-retention",
  });
}

/**
 * Photos of IDs taken at the desk are ordinary booking documents, so they go
 * here: file first, then its record. A file that cannot be deleted keeps its
 * record and is tried again the next night.
 */
async function purgeDeskScans(
  db: Db,
  organizationId: string,
  guestCut: string,
  storage: IdentityStorage,
  batchLimit: number,
): Promise<{ scanned: number; purged: number; failed: number }> {
  const rows = rowsOf<{ id: string; bucket: string; path: string; booking_id: string }>(
    await db.execute(sql`
      select d.id::text as id, d.storage_bucket as bucket, d.storage_path as path, b.id::text as booking_id
        from documents d
        join bookings b on b.id = d.entity_id
       where d.document_type = 'id_document' and d.entity_type = 'booking'
         and b.organization_id = ${organizationId} and d.organization_id = b.organization_id
         and d.storage_bucket is not null and d.storage_path <> ''
         and b.check_out <= ${guestCut}::date
       order by d.created_at
       limit ${batchLimit}`),
  );
  const out = { scanned: rows.length, purged: 0, failed: 0 };
  if (!storage.configured) return out;
  for (const r of rows) {
    const rm = await storage.remove([r.path], r.bucket).catch(() => ({ ok: false }));
    if (!rm.ok) {
      out.failed += 1;
      continue;
    }
    await db.delete(documents).where(and(eq(documents.id, r.id), eq(documents.organizationId, organizationId)));
    out.purged += 1;
    await recordAuditEvent({
      actorUserId: null,
      organizationId,
      action: "guest_id_scan.purged",
      entityType: "booking",
      entityId: r.booking_id,
      metadata: { documentId: r.id, reason: "retention" },
      ipAddress: null,
      userAgent: "system:identity-retention",
    });
  }
  return out;
}

/**
 * One org's retention pass. Idempotent: purged rows are excluded, so a re-run
 * finds nothing. Without configured storage it is a DRY RUN: it counts what
 * would be deleted but changes nothing (rows are not marked purged, so a later
 * run with storage configured still removes the objects).
 */
export async function runIdentityRetentionForOrg(
  db: Db,
  organizationId: string,
  now: Date = new Date(),
  storage: IdentityStorage = getIdentityStorage(),
  batchLimit = 500,
): Promise<RetentionRunResult> {
  const policy = await getRetentionPolicy(db, organizationId);
  const today = isoDay(now);
  const dryRun = !storage.configured;

  // 1) due guest docs: checkout + guestDays has passed.
  const guestCut = guestPurgeCutoff(today, policy.guestDays);
  // Registration numbers and birth dates live in our own table: no storage needed.
  await purgeGuestRegistrations(db, organizationId, guestCut);
  await purgeScannedNumbers(db, organizationId, guestCut);
  const desk = await purgeDeskScans(db, organizationId, guestCut, storage, batchLimit);
  const due: Array<{ id: string; path: string; subjectType: string; subjectId: string; docType: string }> = [];
  const guestRows = rowsOf<{ id: string; path: string; subject_id: string; doc_type: string }>(
    await db.execute(sql`
      select d.id, d.storage_path as path, d.subject_id, d.doc_type
      from identity_documents d
      join bookings b on b.id = d.subject_id and b.organization_id = d.organization_id
      where d.organization_id = ${organizationId}
        and d.subject_type = 'guest'
        and d.status <> 'purged'
        and b.check_out <= ${guestCut}::date
      order by d.created_at
      limit ${batchLimit}`),
  );
  for (const r of guestRows) due.push({ id: r.id, path: r.path, subjectType: "guest", subjectId: r.subject_id, docType: r.doc_type });

  // 2) buyer / investor docs: only when the org opted into a retention window.
  for (const [type, days] of [
    ["buyer", policy.buyerDays],
    ["investor", policy.investorDays],
  ] as const) {
    if (days == null) continue;
    const cutoff = ageCutoff(now, days);
    const rows = await db
      .select({
        id: identityDocuments.id,
        path: identityDocuments.storagePath,
        subjectId: identityDocuments.subjectId,
        docType: identityDocuments.docType,
      })
      .from(identityDocuments)
      .where(
        and(
          eq(identityDocuments.organizationId, organizationId),
          eq(identityDocuments.subjectType, type),
          ne(identityDocuments.status, "purged"),
          lt(sql`coalesce(${identityDocuments.reviewedAt}, ${identityDocuments.submittedAt}, ${identityDocuments.createdAt})`, cutoff),
        ),
      )
      .limit(batchLimit);
    for (const r of rows) due.push({ id: r.id, path: r.path, subjectType: type, subjectId: r.subjectId, docType: r.docType });
  }

  let purged = desk.purged;
  let failed = desk.failed;
  if (!dryRun) {
    for (const d of due) {
      const rm = await storage.remove([d.path]).catch(() => ({ ok: false }));
      if (!rm.ok) {
        failed += 1;
        continue;
      }
      const at = new Date();
      const done = await db
        .update(identityDocuments)
        .set({ status: "purged", purgedAt: at, purgeReason: "retention", updatedAt: at })
        .where(
          and(
            eq(identityDocuments.id, d.id),
            eq(identityDocuments.organizationId, organizationId),
            ne(identityDocuments.status, "purged"),
          ),
        )
        .returning({ id: identityDocuments.id });
      if (done.length > 0) {
        purged += 1;
        await recordAuditEvent({
          actorUserId: null,
          organizationId,
          action: "identity_document.purged",
          entityType: "identity_document",
          entityId: d.id,
          metadata: { subjectType: d.subjectType, subjectId: d.subjectId, docType: d.docType, reason: "retention" },
          ipAddress: null,
          userAgent: "system:identity-retention",
        });
      }
    }
  }

  // 3) docs past their own expiry date: surface as expired.
  let markedExpired = 0;
  if (!dryRun) {
    const exp = await db
      .update(identityDocuments)
      .set({ status: "expired", updatedAt: now })
      .where(
        and(
          eq(identityDocuments.organizationId, organizationId),
          inArray(identityDocuments.status, ["verified", "submitted", "uploaded"]),
          isNotNull(identityDocuments.expiryDate),
          lt(identityDocuments.expiryDate, today),
        ),
      )
      .returning({ id: identityDocuments.id });
    markedExpired = exp.length;
  }

  return { scanned: due.length + desk.scanned, purged, failed, markedExpired, dryRun };
}

