/** Owner terms, taxes owed and paid, and who gets what from a villa. No I/O. */
import { formulaDeductionMagnitudeMinor } from "@/features/finance/statement-net-pure";

export const ORIGINS = { local: "Indonesian", foreign: "Foreigner" } as const;
export const HOLDINGS = {
  personal: "In their own name",
  local_company: "Through an Indonesian company",
  foreign_owned_company: "Through a foreign-owned Indonesian company (PT PMA)",
  company_abroad: "Through a company abroad",
} as const;
export const HOLDING_SHORT: Record<keyof typeof HOLDINGS, string> = {
  personal: "Own name",
  local_company: "Indonesian company",
  foreign_owned_company: "PT PMA",
  company_abroad: "Company abroad",
};
export const TAX_PAYERS = { company: "We hold it back and pay", owner: "The owner pays" } as const;
export const RULE_BASES = { gross: "All income of the month", net: "Income after fees and costs" } as const;

export interface OwnerTerms {
  origin: keyof typeof ORIGINS | null;
  taxResident: boolean | null;
  holding: keyof typeof HOLDINGS | null;
  companyName: string | null;
  hasNpwp: boolean | null;
  npwpLast4: string | null;
  taxPaidBy: keyof typeof TAX_PAYERS | null;
  /** The owner's written word that they pay the tax themselves, and where it is kept. */
  selfPayConfirmedOn: string | null;
  selfPayProof: string | null;
  notes: string | null;
  confirmedByName: string | null;
  confirmedOn: string | null;
}
export const NO_TERMS: OwnerTerms = { origin: null, taxResident: null, holding: null, companyName: null, hasNpwp: null, npwpLast4: null, taxPaidBy: null, selfPayConfirmedOn: null, selfPayProof: null, notes: null, confirmedByName: null, confirmedOn: null };

/** What still has to be asked of the owner, in the order of the form. */
export function missingTerms(t: OwnerTerms): string[] {
  const out: string[] = [];
  if (!t.origin) out.push("local or foreigner");
  if (!t.holding) out.push("how the villa is held");
  if (t.origin === "foreign" && t.taxResident === null) out.push("tax residency");
  if (t.holding && t.holding !== "personal" && !t.companyName) out.push("company name");
  if (t.hasNpwp === null) out.push("NPWP");
  else if (t.hasNpwp && !t.npwpLast4) out.push("NPWP number");
  if (!t.taxPaidBy) out.push("who pays the tax");
  else if (t.taxPaidBy === "owner" && !t.selfPayConfirmedOn) out.push("a written confirmation that they pay the tax");
  return out;
}

/** An Indonesian tax number is 15 digits (old) or 16 (new, the same as NIK for a person), with 22 for a branch. */
export function readNpwp(raw: string): string | null {
  const digits = raw.replace(/[\s.\-/]/g, "");
  return /^(\d{15}|\d{16}|\d{22})$/.test(digits) ? digits : null;
}

/**
 * Points to settle with a tax adviser for this kind of owner. They name the question and the
 * law it comes from, never a rate to apply: nothing here changes a figure.
 */
export function adviserQuestions(t: OwnerTerms): string[] {
  const out = ["Is daily rent of this villa an accommodation service or a lease of a building? The final tax on leases (PP 34/2017) leaves out accommodation services.",
    "Does our contract make us the tenant of the villa or only its manager? An Indonesian company that rents it must hold the lease tax back itself (PP 34/2017, Article 3), even when the owner would rather pay it."];
  const abroad = t.holding === "company_abroad" || (t.origin === "foreign" && t.holding !== "local_company" && t.holding !== "foreign_owned_company" && t.taxResident !== true);
  if (abroad) out.push("What do we hold back from an owner who is not a tax resident of Indonesia (Article 26), and does a tax treaty lower it?");
  if (t.origin === "foreign" && t.holding === "personal") out.push("Does the owner's right to the villa allow renting it out in their own name?");
  if (t.holding === "local_company" || t.holding === "foreign_owned_company") out.push("Which income tax does the owner's company pay itself, and what do we hold back from payments to it?");
  if (t.origin === "local" && t.holding === "personal") out.push("Which income tax does the owner pay on this income, and does anyone have to hold it back?");
  if (t.hasNpwp === false) out.push("Without an NPWP some taxes are held back at a higher rate. Does the owner need to register first?");
  out.push("Who registers for the regional accommodation tax (PBJT) of this villa and files it: the owner or us?");
  return out;
}

export interface TaxRule {
  id: string;
  name: string;
  percent: number;
  base: keyof typeof RULE_BASES;
  paidBy: "company" | "owner";
  fromMonth: string;
  toMonth: string | null;
  dueDay: number | null;
}

export const rulesOf = (rules: TaxRule[], month: string) => rules.filter((r) => r.fromMonth.slice(0, 7) <= month.slice(0, 7) && (!r.toMonth || r.toMonth.slice(0, 7) >= month.slice(0, 7)));

/** Every tax is taken from the same base; one tax does not lower another. */
export const taxOf = (rule: Pick<TaxRule, "percent" | "base">, grossMinor: bigint, netMinor: bigint) =>
  formulaDeductionMagnitudeMinor(rule.base === "gross" ? grossMinor : netMinor, rule.percent);

/** The day of the month after `month`; the 31st becomes the last day of a shorter month. */
export function dueDate(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y!, m! + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y!, m!, Math.min(day, last))).toISOString().slice(0, 10);
}

// ── taxes owed and paid ──────────────────────────────────────────────────────

export interface TaxDue {
  id: string;
  name: string;
  month: string;
  ownerId: string | null;
  ownerName: string | null;
  villaCode: string | null;
  amountMinor: bigint;
  currency: string;
  dueOn: string | null;
  paidBy: "company" | "owner";
  fromStatement: boolean;
  note: string | null;
  payments: { id: string; amountMinor: bigint; paidOn: string; reference: string | null }[];
}
export const paidOf = (d: TaxDue) => d.payments.reduce((s, p) => s + p.amountMinor, 0n);
/** Never below zero: a due that shrank after it was paid shows as paid, not as a debt to us. */
export const leftOf = (d: TaxDue) => (d.amountMinor > paidOf(d) ? d.amountMinor - paidOf(d) : 0n);

export type DueState = "paid" | "late" | "soon" | "open";
export function dueState(d: TaxDue, today: string): DueState {
  if (leftOf(d) === 0n) return "paid";
  if (!d.dueOn) return "open";
  if (d.dueOn < today) return "late";
  return Date.parse(d.dueOn) - Date.parse(today) <= 7 * 86_400_000 ? "soon" : "open";
}

// ── who gets what ────────────────────────────────────────────────────────────

export interface SplitRow {
  key: string;
  villaId: string | null;
  villaCode: string | null;
  ownerId: string;
  ownerName: string;
  currency: string;
  statements: number;
  /** Not approved yet, so the figures may still change. */
  drafts: number;
  incomeMinor: bigint;
  platformMinor: bigint;
  costsMinor: bigint;
  taxMinor: bigint;
  reserveMinor: bigint;
  oursMinor: bigint;
  ownerMinor: bigint;
  paidMinor: bigint;
}
export type SplitStatement = Omit<SplitRow, "key" | "statements" | "drafts"> & { status: string };

const SUMS = ["incomeMinor", "platformMinor", "costsMinor", "taxMinor", "reserveMinor", "oursMinor", "ownerMinor", "paidMinor"] as const;

/** One row per villa and owner; a different currency is a different row. */
export function splitRows(statements: SplitStatement[]): SplitRow[] {
  const rows = new Map<string, SplitRow>();
  for (const { status, ...s } of statements) {
    const key = `${s.villaId ?? "all"}|${s.ownerId}|${s.currency}`;
    const draft = ["draft", "pending_approval", "issued"].includes(status) ? 1 : 0;
    const row = rows.get(key);
    if (!row) rows.set(key, { ...s, key, statements: 1, drafts: draft });
    else {
      row.statements++;
      row.drafts += draft;
      for (const f of SUMS) row[f] += s[f];
    }
  }
  return [...rows.values()].sort((a, b) => (a.villaCode ?? "~").localeCompare(b.villaCode ?? "~", "en", { numeric: true }) || a.ownerName.localeCompare(b.ownerName));
}

export type SplitTotal = Pick<SplitRow, (typeof SUMS)[number] | "currency" | "statements" | "drafts">;
/** Per currency, the one with the most statements first. */
export function splitTotals(rows: SplitRow[]): SplitTotal[] {
  const out = new Map<string, SplitTotal>();
  for (const r of rows) {
    const t = out.get(r.currency);
    if (!t) out.set(r.currency, { ...r });
    else {
      t.statements += r.statements;
      t.drafts += r.drafts;
      for (const f of SUMS) t[f] += r[f];
    }
  }
  return [...out.values()].sort((a, b) => b.statements - a.statements);
}
