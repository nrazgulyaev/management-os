/**
 * Investor payout bank account + classification — pure rules (no DB, no env).
 * Migration 0238.
 */

/** Mandatory delay between GP approval and the first payout to a new account. */
export const PAYOUT_ACCOUNT_COOLING_OFF_HOURS = 24;

export interface BankAccountInput {
  holderName: string;
  bankName: string;
  accountNumber: string;
  swiftCode: string | null;
  currency: string;
  country: string;
}

export function normalizeAccountNumber(raw: string): string {
  return String(raw ?? "").replace(/[\s-]/g, "").toUpperCase();
}

export function last4(accountNumber: string): string {
  const n = normalizeAccountNumber(accountNumber);
  return n.slice(-4);
}

/** "•••• 1234" — the only form in which an account number is ever displayed or audited. */
export function maskAccount(last4Digits: string | null | undefined): string {
  const l = String(last4Digits ?? "").slice(-4);
  return l ? `•••• ${l}` : "••••";
}

export function validateBankAccountInput(
  raw: Partial<Record<keyof BankAccountInput, unknown>>,
): { ok: true; value: BankAccountInput } | { ok: false; error: string } {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const holderName = s(raw.holderName);
  const bankName = s(raw.bankName);
  const accountNumber = normalizeAccountNumber(s(raw.accountNumber));
  const swiftRaw = s(raw.swiftCode).replace(/\s/g, "").toUpperCase();
  const currency = s(raw.currency).toUpperCase();
  const country = s(raw.country).toUpperCase();
  if (holderName.length < 2 || holderName.length > 120) return { ok: false, error: "Account holder name is required (2-120 characters)." };
  if (bankName.length < 2 || bankName.length > 120) return { ok: false, error: "Bank name is required (2-120 characters)." };
  if (!/^[A-Z0-9]{5,34}$/.test(accountNumber)) return { ok: false, error: "Account number / IBAN must be 5-34 letters or digits." };
  if (swiftRaw && !/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swiftRaw)) return { ok: false, error: "SWIFT/BIC must be 8 or 11 characters." };
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: "Currency must be a 3-letter code (e.g. USD)." };
  if (!/^[A-Z]{2}$/.test(country)) return { ok: false, error: "Country must be a 2-letter ISO code (e.g. ID)." };
  return { ok: true, value: { holderName, bankName, accountNumber, swiftCode: swiftRaw || null, currency, country } };
}

export function usableFromAfterApproval(approvedAt: Date, hours = PAYOUT_ACCOUNT_COOLING_OFF_HOURS): Date {
  return new Date(approvedAt.getTime() + hours * 3_600_000);
}

export interface BankRequestLike {
  id: string;
  status: string;
  usableFrom: Date | null;
  decidedAt: Date | null;
}

/**
 * The account a payout may use: the most recently approved request whose
 * cooling-off has elapsed. A newer approved request still cooling off does NOT
 * displace the previous usable one.
 */
export function pickUsableAccount<T extends BankRequestLike>(rows: T[], now: Date): T | null {
  const ok = rows
    .filter((r) => r.status === "approved" && r.usableFrom && r.usableFrom.getTime() <= now.getTime())
    .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0));
  return ok[0] ?? null;
}

/** Approved but still cooling off (the newest such), for display. */
export function pickCoolingOff<T extends BankRequestLike>(rows: T[], now: Date): T | null {
  const c = rows
    .filter((r) => r.status === "approved" && r.usableFrom && r.usableFrom.getTime() > now.getTime())
    .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0));
  return c[0] ?? null;
}

export function canDecide(status: string): boolean {
  return status === "pending";
}

/** Two-person rule: the approver may not be the submitter. */
export function isSelfApproval(submitterAppUserId: string | null, approverAppUserId: string | null): boolean {
  return !!submitterAppUserId && !!approverAppUserId && submitterAppUserId === approverAppUserId;
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

export const INVESTOR_KINDS = ["individual", "company"] as const;
export const RESIDENCY_STATUSES = ["resident", "non_resident"] as const;
export const ACCREDITATIONS = ["none", "accredited", "professional"] as const;

export interface ClassificationInput {
  investorKind: (typeof INVESTOR_KINDS)[number];
  residencyStatus: (typeof RESIDENCY_STATUSES)[number];
  taxResidencyCountry: string | null;
  accreditation: (typeof ACCREDITATIONS)[number];
  accreditationEvidence: string | null;
  isPep: boolean;
  pepNote: string | null;
  sourceOfFunds: string | null;
}

export function validateClassification(
  raw: Partial<Record<keyof ClassificationInput, unknown>>,
): { ok: true; value: ClassificationInput } | { ok: false; error: string } {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const kind = s(raw.investorKind);
  const res = s(raw.residencyStatus);
  const acc = s(raw.accreditation);
  if (!(INVESTOR_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Choose individual or company." };
  if (!(RESIDENCY_STATUSES as readonly string[]).includes(res)) return { ok: false, error: "Choose resident or non-resident." };
  if (!(ACCREDITATIONS as readonly string[]).includes(acc)) return { ok: false, error: "Invalid accreditation value." };
  const country = s(raw.taxResidencyCountry).toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) return { ok: false, error: "Tax residency must be a 2-letter ISO country code." };
  const evidence = s(raw.accreditationEvidence);
  if (acc !== "none" && evidence.length < 3) return { ok: false, error: "An evidence note is required for accredited / professional investors." };
  const isPep = raw.isPep === true;
  const pepNote = s(raw.pepNote);
  if (isPep && pepNote.length < 3) return { ok: false, error: "Describe the PEP position / relationship." };
  const cap = (x: string, n: number) => x.slice(0, n);
  return {
    ok: true,
    value: {
      investorKind: kind as ClassificationInput["investorKind"],
      residencyStatus: res as ClassificationInput["residencyStatus"],
      taxResidencyCountry: country || null,
      accreditation: acc as ClassificationInput["accreditation"],
      accreditationEvidence: evidence ? cap(evidence, 1000) : null,
      isPep,
      pepNote: pepNote ? cap(pepNote, 1000) : null,
      sourceOfFunds: s(raw.sourceOfFunds) ? cap(s(raw.sourceOfFunds), 2000) : null,
    },
  };
}
