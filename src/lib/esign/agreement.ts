/**
 * Pure helpers for the investor subscription-agreement e-signature (Phase 4 #3).
 * No I/O, no "server-only": unit-testable and shared by the provider seam and
 * the operator evidence view.
 */

import { createHash } from "node:crypto";

export const INVESTOR_ESIGN_METHOD_TYPED_NAME = "typed_name";

/** Consent wording shown to (and stored with) every typed-name signature. */
export const INVESTOR_ESIGN_CONSENT_TEXT =
  "By typing my full legal name below I confirm that I have read the " +
  "subscription / capital commitment terms shown on this page and that I intend " +
  "my typed name to be my electronic signature on this commitment. This is a " +
  "typed-name electronic signature recorded by Arconique; it is not a " +
  "certified or provider-verified digital signature.";

/** The terms that are bound to a signature by hash. All strings, stable keys. */
export interface AgreementPayload {
  commitmentCode: string;
  committedAmountMinor: string;
  committedCurrency: string;
  committedAmountUsdMinor: string;
  profitSharePercent: string;
  capitalReturnPriority: number;
  projectId: string | null;
  projectName: string | null;
  investorLegalName: string;
  investorCode: string;
  /** yyyy-mm-dd (UTC) of the signature. */
  agreementDate: string;
  termsVersion: 1;
}

/** Deterministic JSON: keys sorted recursively, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function hashAgreementPayload(payload: AgreementPayload): string {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

export function agreementDateUtc(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Trim + collapse whitespace; the stored/compared signer name. */
export function normalizeSignerName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** A typed signature must plausibly be a name: 2–160 chars, has a letter. */
export function isPlausibleSignerName(raw: string): boolean {
  const n = normalizeSignerName(raw);
  return n.length >= 2 && n.length <= 160 && /\p{L}/u.test(n);
}
