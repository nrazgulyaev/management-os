/**
 * Pure rules for the shared identity-document capability (buyer / investor /
 * guest). No I/O: shared by the client uploaders (early validation), the
 * server actions (enforcement), the retention job and tests.
 */

export type IdentitySubjectType = "buyer" | "investor" | "guest";
export const IDENTITY_SUBJECT_TYPES: readonly IdentitySubjectType[] = ["buyer", "investor", "guest"];

export type IdentityDocType = "passport" | "ktp" | "kitas" | "driver_licence" | "company_deed";

export const IDENTITY_DOC_TYPE_LABEL: Record<IdentityDocType, string> = {
  passport: "Passport",
  ktp: "KTP (Indonesian ID)",
  kitas: "KITAS / KITAP",
  driver_licence: "Driver licence",
  company_deed: "Company deed",
};

export type IdentityStatus =
  | "uploaded"
  | "submitted"
  | "verified"
  | "rejected"
  | "expired"
  | "purged";

export const IDENTITY_STATUS_LABEL: Record<IdentityStatus, string> = {
  uploaded: "Uploaded - not submitted",
  submitted: "Submitted - awaiting review",
  verified: "Verified",
  rejected: "Rejected",
  expired: "Expired",
  purged: "Deleted",
};

/** Heading of one document slot: guests count adults; other subjects have an ID and a deed. */
export function identitySlotLabel(subject: IdentitySubjectType, slot: number): string {
  if (subject === "guest") return `Adult ${slot + 1}`;
  return slot === 1 ? "Company deed" : "ID";
}

/** Doc types a person may pick per subject. Company deed is investor/buyer only. */
export function allowedDocTypes(subject: IdentitySubjectType, slot: number): IdentityDocType[] {
  if (subject === "guest") return ["passport", "kitas", "ktp"];
  if (slot === 1) return ["company_deed"];
  return ["passport", "ktp", "kitas", "driver_licence"];
}

export function isIdentityDocType(v: unknown): v is IdentityDocType {
  return typeof v === "string" && v in IDENTITY_DOC_TYPE_LABEL;
}

export function isIdentitySubjectType(v: unknown): v is IdentitySubjectType {
  return v === "buyer" || v === "investor" || v === "guest";
}

// ── upload rules ──────────────────────────────────────────────────────────

export const IDENTITY_BUCKET = "arconique-documents";
export const IDENTITY_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const IDENTITY_UPLOAD_MIME_TYPES: readonly string[] = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
];
export const IDENTITY_UPLOAD_ACCEPT = IDENTITY_UPLOAD_MIME_TYPES.join(",");
export const IDENTITY_UPLOAD_LABEL = "PDF, PNG, JPEG or WebP up to 10 MB";
export const IDENTITY_SLOT_MAX = 30;

const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
export function identityExtension(mime: string): string {
  return EXT[mime] ?? "bin";
}

export function validateIdentityFile(file: { type: string; size: number }): string | null {
  if (!IDENTITY_UPLOAD_MIME_TYPES.includes(file.type)) {
    return `Unsupported file type (${file.type || "unknown"}). Allowed: ${IDENTITY_UPLOAD_LABEL}.`;
  }
  if (!(file.size > 0)) return "The file is empty.";
  if (file.size > IDENTITY_UPLOAD_MAX_BYTES) {
    return `File is ${(file.size / 1048576).toFixed(1)} MB - the limit is 10 MB.`;
  }
  return null;
}

/** Org-partitioned private storage prefix for one subject. */
export function identityPathPrefix(
  organizationId: string,
  subject: IdentitySubjectType,
  subjectId: string,
): string {
  return `org/${organizationId}/identity/${subject}/${subjectId}/`;
}

/** True when `path` is exactly prefix + a server-issued `<uuid>.<ext>`. */
export function isIssuedIdentityPath(
  path: string,
  organizationId: string,
  subject: IdentitySubjectType,
  subjectId: string,
): boolean {
  const prefix = identityPathPrefix(organizationId, subject, subjectId);
  if (!path.startsWith(prefix)) return false;
  return /^[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(path.slice(prefix.length));
}

// ── metadata validation ───────────────────────────────────────────────────

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM-DD for `d` in UTC. */
export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isRealIsoDate(v: string): boolean {
  if (!ISO_DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && isoDay(d) === v;
}

export interface IdentityMetaInput {
  docType: string;
  country?: string | null;
  expiryDate?: string | null;
  /** Optional document number: only the masked form is ever stored. */
  documentNumber?: string | null;
}

export interface IdentityMeta {
  docType: IdentityDocType;
  country: string | null;
  expiryDate: string | null;
  numberMasked: string | null;
}

/**
 * Validates + normalises the metadata a person types in. `today` is injectable
 * for tests (YYYY-MM-DD). Expiry must be today or later and within 30 years.
 */
export function validateIdentityMeta(
  input: IdentityMetaInput,
  opts: { subject: IdentitySubjectType; slot: number; today?: string },
): { ok: true; meta: IdentityMeta } | { ok: false; error: string } {
  if (!isIdentityDocType(input.docType)) return { ok: false, error: "Choose a document type." };
  if (!allowedDocTypes(opts.subject, opts.slot).includes(input.docType)) {
    return { ok: false, error: "This document type is not accepted here." };
  }
  let country: string | null = null;
  const rawCountry = (input.country ?? "").trim().toUpperCase();
  if (rawCountry) {
    if (!/^[A-Z]{2}$/.test(rawCountry)) return { ok: false, error: "Choose the issuing country." };
    country = rawCountry;
  } else if (input.docType !== "company_deed") {
    return { ok: false, error: "Choose the issuing country." };
  }
  let expiryDate: string | null = null;
  const rawExpiry = (input.expiryDate ?? "").trim();
  if (rawExpiry) {
    if (!isRealIsoDate(rawExpiry)) return { ok: false, error: "Enter the expiry date as YYYY-MM-DD." };
    const today = opts.today ?? isoDay(new Date());
    if (rawExpiry < today) return { ok: false, error: "This document has already expired." };
    const limit = isoDay(new Date(new Date(`${today}T00:00:00Z`).getTime() + 30 * 366 * 86400000));
    if (rawExpiry > limit) return { ok: false, error: "The expiry date looks wrong." };
    expiryDate = rawExpiry;
  } else if (input.docType !== "company_deed" && input.docType !== "ktp") {
    // KTP can be lifetime ("seumur hidup"); everything else carries an expiry.
    return { ok: false, error: "Enter the expiry date." };
  }
  return {
    ok: true,
    meta: {
      docType: input.docType,
      country,
      expiryDate,
      numberMasked: maskDocumentNumber(input.documentNumber),
    },
  };
}

/**
 * Masks a document number for storage/display/logs: only the last 4
 * alphanumerics survive. Never returns the full number.
 */
export function maskDocumentNumber(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/[^A-Za-z0-9]/g, "");
  if (s.length < 4) return s.length === 0 ? null : "••••";
  return `•••• ${s.slice(-4).toUpperCase()}`;
}

/** Scrubs anything that looks like a long id number out of free text (logs). */
export function redactIdNumbers(text: string): string {
  return text.replace(/\b[A-Za-z0-9]{6,}\b/g, (m) => (/\d/.test(m) ? "[redacted]" : m));
}

// ── status machine ────────────────────────────────────────────────────────

export function canStaffReview(status: IdentityStatus): boolean {
  return status === "submitted";
}

/** Replacement/removal by the owner of the document. */
export function canSubjectReplace(status: IdentityStatus): boolean {
  return status === "uploaded" || status === "rejected" || status === "expired" || status === "submitted";
}

/** A document whose expiry date has passed counts as expired even if 'verified'. */
export function effectiveStatus(
  status: IdentityStatus,
  expiryDate: string | null,
  today: string,
): IdentityStatus {
  if (status === "purged") return "purged";
  if (expiryDate && expiryDate < today && status !== "rejected") return "expired";
  return status;
}

export function validateReviewInput(
  decision: string,
  reason: string | null | undefined,
): { ok: true; decision: "verify" | "reject"; reason: string | null } | { ok: false; error: string } {
  if (decision !== "verify" && decision !== "reject") return { ok: false, error: "Unknown decision." };
  const r = (reason ?? "").trim();
  if (decision === "reject" && r.length < 3) {
    return { ok: false, error: "A rejection reason is required (min 3 characters)." };
  }
  if (r.length > 500) return { ok: false, error: "The reason is too long." };
  return { ok: true, decision, reason: r || null };
}

// ── guest readiness ───────────────────────────────────────────────────────

export interface GuestIdReadiness {
  required: number;
  uploaded: number;
  verified: number;
  rejected: number;
  expired: number;
  /** none | partial | uploaded (all slots, unverified) | verified (all slots verified) */
  level: "none" | "partial" | "uploaded" | "verified";
  label: string;
}

/**
 * Check-in readiness for a booking: one ID per adult. `rows` are the LIVE
 * (non-purged) rows of the booking, any slot order.
 */
export function guestIdReadiness(
  adults: number | null | undefined,
  rows: Array<{ slot: number; status: IdentityStatus; expiryDate: string | null }>,
  today: string,
): GuestIdReadiness {
  const required = Math.max(1, Math.min(IDENTITY_SLOT_MAX, adults ?? 1));
  const live = rows.filter((r) => r.slot < required && r.status !== "purged");
  let verified = 0;
  let rejected = 0;
  let expired = 0;
  for (const r of live) {
    const eff = effectiveStatus(r.status, r.expiryDate, today);
    if (eff === "verified") verified += 1;
    else if (eff === "rejected") rejected += 1;
    else if (eff === "expired") expired += 1;
  }
  const uploaded = live.length;
  let level: GuestIdReadiness["level"] = "none";
  if (verified === required) level = "verified";
  else if (uploaded >= required && rejected === 0 && expired === 0) level = "uploaded";
  else if (uploaded > 0) level = "partial";
  const label =
    level === "verified"
      ? `ID verified (${verified}/${required})`
      : level === "none"
        ? `No ID uploaded (0/${required})`
        : `ID ${uploaded}/${required} uploaded${verified ? `, ${verified} verified` : ""}${rejected ? `, ${rejected} rejected` : ""}${expired ? `, ${expired} expired` : ""}`;
  return { required, uploaded, verified, rejected, expired, level, label };
}

// ── retention ─────────────────────────────────────────────────────────────

export const DEFAULT_GUEST_RETENTION_DAYS = 30;

export interface RetentionPolicy {
  guestDays: number;
  /** null = keep until account closure (manual purge). */
  buyerDays: number | null;
  investorDays: number | null;
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  guestDays: DEFAULT_GUEST_RETENTION_DAYS,
  buyerDays: null,
  investorDays: null,
};

export function validateRetentionInput(input: {
  guestDays: unknown;
  buyerDays: unknown;
  investorDays: unknown;
}): { ok: true; policy: RetentionPolicy } | { ok: false; error: string } {
  const g = Number(input.guestDays);
  if (!Number.isInteger(g) || g < 1 || g > 3650) {
    return { ok: false, error: "Guest retention must be 1 to 3650 days." };
  }
  const opt = (v: unknown, label: string): { ok: true; v: number | null } | { ok: false; error: string } => {
    if (v === null || v === undefined || String(v).trim() === "") return { ok: true, v: null };
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 3650) {
      return { ok: false, error: `${label} retention must be empty (keep until account closure) or 1 to 3650 days.` };
    }
    return { ok: true, v: n };
  };
  const b = opt(input.buyerDays, "Buyer");
  if (!b.ok) return b;
  const i = opt(input.investorDays, "Investor");
  if (!i.ok) return i;
  return { ok: true, policy: { guestDays: g, buyerDays: b.v, investorDays: i.v } };
}

/** YYYY-MM-DD cutoff: a guest ID whose checkout is on/before this is due. */
export function guestPurgeCutoff(today: string, days: number): string {
  return isoDay(new Date(new Date(`${today}T00:00:00Z`).getTime() - days * 86400000));
}

/** Timestamp cutoff for buyer/investor docs (days after the last decision/upload). */
export function ageCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86400000);
}

/** All ISO-3166 alpha-2 codes the runtime can name, sorted by English name. */
export function countryOptions(): Array<{ code: string; name: string }> {
  const dn = new Intl.DisplayNames(["en"], { type: "region" });
  const out: Array<{ code: string; name: string }> = [];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      let name: string | undefined;
      try {
        name = dn.of(code);
      } catch {
        name = undefined;
      }
      if (name && name !== code && !/^Unknown/i.test(name)) out.push({ code, name });
    }
  }
  return out.sort((x, y) => x.name.localeCompare(y.name));
}

/** Provider seam: a future KYC vendor (Privy.id / Verihubs) plugs in here. */
export type IdentityVerificationMethod = "manual";
export const IDENTITY_VERIFICATION_METHOD: IdentityVerificationMethod = "manual";
