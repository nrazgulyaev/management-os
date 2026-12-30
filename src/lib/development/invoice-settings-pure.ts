/** Invoice issuer settings: validation and the "can this invoice be sent" rule. */

export const INVOICE_SETTINGS_FIELDS = [
  "legalName",
  "address",
  "taxId",
  "billingEmail",
  "billingPhone",
  "bankName",
  "bankAccountName",
  "bankAccountNumber",
  "bankSwift",
  "paymentNote",
] as const;

/** Only an owner agreement needs these; an invoice does not. */
export const PARTY_FIELDS = ["registrationNumber", "signatoryName", "signatoryTitle"] as const;
export type PartyField = (typeof PARTY_FIELDS)[number];

export type InvoiceSettingsField = (typeof INVOICE_SETTINGS_FIELDS)[number];
export type InvoiceSettings = Record<InvoiceSettingsField, string | null>;

export const INVOICE_SETTINGS_PATH = "/development-os/settings/invoicing";
/** Permission to change who buyers are told to pay. */
export const INVOICE_SETTINGS_PERMISSION = "finance.approve_payout";

const MAX: Record<InvoiceSettingsField, number> = {
  legalName: 160,
  address: 500,
  taxId: 40,
  billingEmail: 160,
  billingPhone: 40,
  bankName: 120,
  bankAccountName: 160,
  bankAccountNumber: 40,
  bankSwift: 11,
  paymentNote: 500,
};

const MULTILINE = new Set<InvoiceSettingsField>(["address", "paymentNote"]);
const BANK_FIELDS = ["bankName", "bankAccountName", "bankAccountNumber"] as const;

export type InvoiceSettingsValidation =
  | { ok: true; value: InvoiceSettings }
  | { ok: false; errors: Partial<Record<InvoiceSettingsField, string>> };

export function validateInvoiceSettings(input: Record<string, unknown>): InvoiceSettingsValidation {
  const errors: Partial<Record<InvoiceSettingsField, string>> = {};
  const value = {} as InvoiceSettings;
  for (const field of INVOICE_SETTINGS_FIELDS) {
    const raw = typeof input[field] === "string" ? (input[field] as string) : "";
    let v = raw.replace(/\r\n?/g, "\n").trim();
    if (!MULTILINE.has(field)) v = v.replace(/\s+/g, " ");
    if (field === "bankSwift") v = v.replace(/ /g, "").toUpperCase();
    if (v.length > MAX[field]) errors[field] = `Use at most ${MAX[field]} characters.`;
    value[field] = v || null;
  }
  const { billingEmail, billingPhone, bankAccountNumber, bankSwift, legalName } = value;
  if (legalName && legalName.length < 2) errors.legalName = "Enter the full legal name.";
  if (billingEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(billingEmail)) errors.billingEmail = "Enter a valid email.";
  if (billingPhone && !/^\+?[0-9 ()-]{5,}$/.test(billingPhone)) errors.billingPhone = "Digits, spaces, +, ( ) and - only.";
  if (bankAccountNumber && !/^[A-Za-z0-9 -]{4,}$/.test(bankAccountNumber)) {
    errors.bankAccountNumber = "4 to 40 letters, digits, spaces or dashes.";
  }
  if (bankSwift && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bankSwift)) errors.bankSwift = "A SWIFT code has 8 or 11 characters.";
  // Bank details are all or nothing: a number without a bank cannot be paid.
  if (BANK_FIELDS.some((f) => value[f])) {
    for (const f of BANK_FIELDS) if (!value[f]) errors[f] ??= "Required with the other bank details.";
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

export function hasBankDetails(s: InvoiceSettings | null | undefined): boolean {
  return !!s && BANK_FIELDS.every((f) => !!s[f]);
}

/** What still blocks sending, in words; empty when the invoice can go out. */
export function missingForSending(s: InvoiceSettings | null | undefined): string[] {
  const missing: string[] = [];
  if (!s?.legalName) missing.push("legal name");
  if (!hasBankDetails(s)) missing.push("bank account details");
  return missing;
}

export function lastFour(accountNumber: string | null | undefined): string | null {
  const digits = (accountNumber ?? "").replace(/[ -]/g, "");
  return digits ? digits.slice(-4) : null;
}
