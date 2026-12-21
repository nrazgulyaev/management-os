/**
 * Pure helpers for the buyer-contract e-signature ceremony (migration 0224).
 * No I/O, no "server-only": unit-testable. Hashing / OTP / token / state logic.
 *
 * HONESTY: this is an electronic signature with audit evidence (document hash,
 * emailed one-time code, typed name, consent, IP / user agent, timestamps). It
 * is NOT a certified (PSrE) digital signature.
 */

import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "./agreement";

export { canonicalJson };

export const ESIGN_TOKEN_TTL_DAYS = 7;
export const ESIGN_OTP_TTL_MINUTES = 10;
export const ESIGN_OTP_MAX_ATTEMPTS = 5;
export const ESIGN_OTP_MAX_SENDS = 4;
export const ESIGN_OTP_RESEND_COOLDOWN_SECONDS = 60;
/** After the code is verified the signer has this long to complete signing. */
export const ESIGN_VERIFIED_WINDOW_MINUTES = 30;

export const ESIGN_CONSENT_TEXT =
  "I have read the contract summary shown on this page. By typing my full legal " +
  "name below I confirm that I intend it to be my electronic signature on this " +
  "contract, and that I received the one-time code at my own email address. " +
  "This is an electronic signature with an audit trail (document fingerprint, " +
  "one-time code, IP address, timestamps) recorded by Arconique; it is not a " +
  "certified (PSrE) digital signature.";

export type EnvelopeStatus =
  | "sent"
  | "viewed"
  | "otp_verified"
  | "signed"
  | "revoked"
  | "superseded";

export const TERMINAL_STATUSES: readonly EnvelopeStatus[] = ["signed", "revoked", "superseded"];

export const ENVELOPE_STATUS_LABEL: Record<string, string> = {
  sent: "Sent",
  viewed: "Viewed",
  otp_verified: "Code verified",
  signed: "Signed",
  revoked: "Revoked",
  superseded: "Voided (document changed)",
  expired: "Expired",
};

// ---- document snapshot -----------------------------------------------------

export interface SnapshotPart {
  sequence: number;
  componentType: string;
  componentName: string;
  amountUsdMinor: string;
  amountIdrMinor: string;
  taxRate: string;
  taxBearer: string;
  taxAmountUsdMinor: string;
}

/** The terms bound to a signature by hash. Strings only, stable keys. */
export interface ContractSnapshot {
  version: 1;
  contractGroupId: string;
  groupType: string;
  projectName: string;
  unitCode: string;
  buyerName: string;
  contractDate: string;
  totalUsdMinor: string;
  totalIdrMinor: string;
  fxRate: string;
  parts: SnapshotPart[];
}

export function hashSnapshot(snapshot: ContractSnapshot | InvestorCommitmentSnapshot): string {
  return createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
}

// ---- investor subscription / commitment document (migration 0230) -----------

export const ESIGN_SUBJECT_CONTRACT_GROUP = "contract_group";
export const ESIGN_SUBJECT_INVESTOR_COMMITMENT = "investor_commitment";
export type EsignSubjectType = typeof ESIGN_SUBJECT_CONTRACT_GROUP | typeof ESIGN_SUBJECT_INVESTOR_COMMITMENT;

export const ESIGN_INVESTOR_CONSENT_TEXT =
  "I have read the subscription / capital commitment terms shown on this page. " +
  "By typing my full legal name below I confirm that I intend it to be my " +
  "electronic signature on this commitment, and that I received the one-time " +
  "code at my own email address. This is an electronic signature with an audit " +
  "trail (document fingerprint, one-time code, IP address, timestamps) recorded " +
  "by Arconique; it is not a certified (PSrE) digital signature.";

/** Consent wording shown to (and stored with) a signature of the given subject. */
export function consentTextFor(subjectType: string): string {
  return subjectType === ESIGN_SUBJECT_INVESTOR_COMMITMENT ? ESIGN_INVESTOR_CONSENT_TEXT : ESIGN_CONSENT_TEXT;
}

/** The commitment terms bound to an investor signature by hash. Strings only, stable keys. */
export interface InvestorCommitmentSnapshot {
  version: 1;
  kind: "investor_commitment";
  commitmentId: string;
  commitmentCode: string;
  investorId: string;
  investorCode: string;
  investorLegalName: string;
  projectId: string | null;
  projectName: string | null;
  committedAmountMinor: string;
  committedCurrency: string;
  committedAmountUsdMinor: string;
  fxRateAtCommitment: string;
  profitSharePercent: string;
  capitalReturnPriority: number;
  isLandownerJv: boolean;
}

export function isInvestorSnapshot(s: unknown): s is InvestorCommitmentSnapshot {
  return !!s && typeof s === "object" && (s as { kind?: unknown }).kind === "investor_commitment";
}

export interface InvestorCommitmentFacts {
  commitmentId: string;
  commitmentCode: string;
  investorId: string;
  investorCode: string;
  investorLegalName: string;
  projectId: string | null;
  projectName: string | null;
  committedAmountMinor: bigint | string;
  committedCurrency: string;
  committedAmountUsdMinor: bigint | string;
  fxRateAtCommitment: string | number;
  profitSharePercent: string | number;
  capitalReturnPriority: number;
  isLandownerJv: boolean;
}

/** Pure: DB facts -> the frozen snapshot (volatile fields like status/signedAt are NOT part of it). */
export function buildInvestorCommitmentSnapshot(f: InvestorCommitmentFacts): InvestorCommitmentSnapshot {
  return {
    version: 1,
    kind: "investor_commitment",
    commitmentId: f.commitmentId,
    commitmentCode: f.commitmentCode,
    investorId: f.investorId,
    investorCode: f.investorCode,
    investorLegalName: f.investorLegalName,
    projectId: f.projectId,
    projectName: f.projectName,
    committedAmountMinor: f.committedAmountMinor.toString(),
    committedCurrency: f.committedCurrency,
    committedAmountUsdMinor: f.committedAmountUsdMinor.toString(),
    fxRateAtCommitment: String(f.fxRateAtCommitment),
    profitSharePercent: String(f.profitSharePercent),
    capitalReturnPriority: f.capitalReturnPriority,
    isLandownerJv: f.isLandownerJv,
  };
}

// ---- tokens ------------------------------------------------------------------

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(`esign-token:${token}`).digest("hex");
}

// ---- OTP ----------------------------------------------------------------------

/** 6 digits, uniformly random, leading zeros allowed. */
export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function generateSalt(): string {
  return randomBytes(16).toString("hex");
}

/** Bound to the envelope id so a code is never valid for another envelope. */
export function hashOtp(code: string, salt: string, envelopeId: string): string {
  return createHash("sha256").update(`esign-otp:${envelopeId}:${salt}:${code}`).digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb);
}

export function normalizeOtpInput(raw: string): string {
  return raw.replace(/\s+/g, "");
}

export function isWellFormedOtp(raw: string): boolean {
  return /^\d{6}$/.test(normalizeOtpInput(raw));
}

export interface OtpState {
  otpHash: string | null;
  otpSalt: string | null;
  otpExpiresAt: Date | null;
  otpAttempts: number;
}

export type OtpCheck =
  | { result: "ok" }
  | { result: "no_code" }
  | { result: "expired" }
  | { result: "locked" }
  | { result: "wrong"; attemptsLeft: number };

/** Pure decision for one verification attempt. Caller persists the counters. */
export function checkOtp(
  state: OtpState,
  submitted: string,
  envelopeId: string,
  now: Date,
): OtpCheck {
  if (!state.otpHash || !state.otpSalt || !state.otpExpiresAt) return { result: "no_code" };
  if (state.otpAttempts >= ESIGN_OTP_MAX_ATTEMPTS) return { result: "locked" };
  if (now.getTime() > state.otpExpiresAt.getTime()) return { result: "expired" };
  const code = normalizeOtpInput(submitted);
  if (isWellFormedOtp(code) && safeEqualHex(hashOtp(code, state.otpSalt, envelopeId), state.otpHash)) {
    return { result: "ok" };
  }
  return { result: "wrong", attemptsLeft: Math.max(0, ESIGN_OTP_MAX_ATTEMPTS - (state.otpAttempts + 1)) };
}

export function canSendOtp(
  sentCount: number,
  lastSentAt: Date | null,
  now: Date,
): { ok: true } | { ok: false; reason: "limit" | "cooldown"; retryInSeconds?: number } {
  if (sentCount >= ESIGN_OTP_MAX_SENDS) return { ok: false, reason: "limit" };
  if (lastSentAt) {
    const wait = ESIGN_OTP_RESEND_COOLDOWN_SECONDS * 1000 - (now.getTime() - lastSentAt.getTime());
    if (wait > 0) return { ok: false, reason: "cooldown", retryInSeconds: Math.ceil(wait / 1000) };
  }
  return { ok: true };
}

// ---- state -----------------------------------------------------------------------

export interface EnvelopeFacts {
  status: string;
  tokenExpiresAt: Date;
  otpVerifiedAt: Date | null;
}

/** Effective status for display: a non-terminal envelope past expiry is "expired". */
export function effectiveStatus(e: Pick<EnvelopeFacts, "status" | "tokenExpiresAt">, now: Date): string {
  if ((TERMINAL_STATUSES as readonly string[]).includes(e.status)) return e.status;
  return now.getTime() > e.tokenExpiresAt.getTime() ? "expired" : e.status;
}

export type SignGate =
  | { ok: true }
  | { ok: false; reason: "terminal" | "expired" | "not_verified" | "verification_stale" };

export function canSign(e: EnvelopeFacts, now: Date): SignGate {
  if ((TERMINAL_STATUSES as readonly string[]).includes(e.status)) return { ok: false, reason: "terminal" };
  if (now.getTime() > e.tokenExpiresAt.getTime()) return { ok: false, reason: "expired" };
  if (e.status !== "otp_verified" || !e.otpVerifiedAt) return { ok: false, reason: "not_verified" };
  if (now.getTime() - e.otpVerifiedAt.getTime() > ESIGN_VERIFIED_WINDOW_MINUTES * 60_000) {
    return { ok: false, reason: "verification_stale" };
  }
  return { ok: true };
}

export function tokenExpiry(now: Date): Date {
  return new Date(now.getTime() + ESIGN_TOKEN_TTL_DAYS * 86_400_000);
}

export function otpExpiry(now: Date): Date {
  return new Date(now.getTime() + ESIGN_OTP_TTL_MINUTES * 60_000);
}

export function isPlausibleEmail(raw: string): boolean {
  const v = raw.trim();
  return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

export function maskEmail(email: string): string {
  const [u, d] = email.split("@");
  if (!u || !d) return "***";
  return `${u.slice(0, 1)}***@${d}`;
}

/** "+62•••••1234": country prefix + last 4 digits only. */
export function maskPhone(phone: string): string {
  const d = phone.replace(/[^\d]/g, "");
  if (d.length < 8) return "***";
  return `+${d.slice(0, 2)}•••••${d.slice(-4)}`;
}

/** Case/space-insensitive name match used as a soft check (typed vs expected). */
export function namesMatch(a: string, b: string): boolean {
  const n = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return n(a) === n(b);
}
