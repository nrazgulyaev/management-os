/** One person's pay for a month or a THR: what was calculated, what was typed over it, and who pays it. */
import type { PtkpStatus } from "@/lib/db/schema/payroll";
import { computeProration, computeStatutory, pph21On, prorateMinor, type StatutorySettings } from "./statutory";
import { thrDue, type ThrReason } from "./thr-pure";

export const AMOUNTS = [
  "gross",
  "employerKesehatan",
  "employeeKesehatan",
  "employerJht",
  "employeeJht",
  "employerJp",
  "employeeJp",
  "employerJkk",
  "employerJkm",
  "pph21",
] as const;
export type AmountKey = (typeof AMOUNTS)[number];
export type Amounts = Record<AmountKey, bigint>;
export type Edits = Partial<Amounts>;

/** THR carries no BPJS, so only its sum and the tax can be changed. */
export const THR_AMOUNTS: readonly AmountKey[] = ["gross", "pph21"];

export interface Target {
  villaId: string | null;
  projectId: string | null;
  scope: "villa" | "project_pool" | "company";
  weight: number;
}

export interface Member {
  id: string;
  name: string;
  role: string;
  compMode: string;
  costBearer: string;
  currency: string;
  /** Pay for a full month, before days and contributions. */
  monthMinor: bigint;
  hiredOn: string | null;
  endedOn: string | null;
  statutoryEnabled: boolean;
  bpjsHealth: boolean;
  bpjsWork: boolean;
  bpjsPension: boolean;
  ptkpStatus: PtkpStatus | null;
  noNpwp: boolean;
  targets: Target[];
}

export interface Slip {
  member: Member;
  /** Before changes by hand; contributions already follow a changed salary. */
  calculated: Amounts;
  amounts: Amounts;
  edited: AmountKey[];
  note: string | null;
  /** Days of the month, or months of the year for THR. */
  part: number;
  of: number;
  terCategory: string | null;
  thrReason: ThrReason | null;
  employerMinor: bigint;
  employeeMinor: bigint;
  netMinor: bigint;
  costMinor: bigint;
}

const sum = (...xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

function finish(member: Member, calculated: Amounts, edits: Edits, note: string | null, rest: Pick<Slip, "part" | "of" | "terCategory" | "thrReason">): Slip {
  const amounts = { ...calculated, ...edits };
  const employerMinor = sum(amounts.employerJht, amounts.employerJkk, amounts.employerJkm, amounts.employerJp, amounts.employerKesehatan);
  const employeeMinor = sum(amounts.employeeJht, amounts.employeeJp, amounts.employeeKesehatan);
  return {
    member,
    calculated,
    amounts,
    edited: AMOUNTS.filter((k) => edits[k] !== undefined),
    note,
    ...rest,
    employerMinor,
    employeeMinor,
    netMinor: amounts.gross - employeeMinor - amounts.pph21,
    costMinor: amounts.gross + employerMinor,
  };
}

/** Whether BPJS and tax are counted: rates and caps are in the settings' currency only. */
export const withStatutory = (m: Member, s: StatutorySettings, currency = "IDR") => s.statutoryEnabled && m.statutoryEnabled && m.currency === currency;

export interface ThrTaxed {
  grossMinor: bigint;
  pph21Minor: bigint;
}

/** Salary for a month; null when the person did not work in it. */
export function salarySlip(
  member: Member,
  periodMonth: string,
  settings: StatutorySettings,
  edits: Edits = {},
  note: string | null = null,
  /** THR posted in the same month: tax is taken from both together. */
  thr: ThrTaxed = { grossMinor: 0n, pph21Minor: 0n },
): Slip | null {
  const days = computeProration(periodMonth, member.hiredOn, member.endedOn);
  if (!days.active) return null;
  const earned = prorateMinor(member.monthMinor, days);
  const gross = edits.gross ?? earned;
  const on = withStatutory(member, settings);
  const s = computeStatutory(gross, member.ptkpStatus, { ...settings, statutoryEnabled: on }, {
    noNpwp: member.noNpwp,
    health: member.bpjsHealth,
    work: member.bpjsWork,
    pension: member.bpjsPension,
  });
  let pph21 = s.pph21Minor;
  if (on && thr.grossMinor > 0n) {
    const both = pph21On(taxable(gross, s.employer.jkkMinor, s.employer.jkmMinor, s.employer.kesehatanMinor) + thr.grossMinor, member.ptkpStatus, settings, member.noNpwp);
    pph21 = both > thr.pph21Minor ? both - thr.pph21Minor : 0n;
  }
  const calculated: Amounts = {
    gross: earned,
    employerJht: s.employer.jhtMinor,
    employerJkk: s.employer.jkkMinor,
    employerJkm: s.employer.jkmMinor,
    employerJp: s.employer.jpMinor,
    employerKesehatan: s.employer.kesehatanMinor,
    employeeJht: s.employee.jhtMinor,
    employeeJp: s.employee.jpMinor,
    employeeKesehatan: s.employee.kesehatanMinor,
    pph21,
  };
  return finish(member, calculated, edits, note, { part: days.numerator, of: days.denominator, terCategory: s.terCategory, thrReason: null });
}

const taxable = (gross: bigint, jkk: bigint, jkm: bigint, health: bigint) => gross + jkk + jkm + health;

/** THR for one holiday. Its tax is what it adds to the tax of the month it is paid in. */
export function thrSlip(member: Member, date: string, settings: StatutorySettings, edits: Edits = {}, note: string | null = null, salary: Slip | null = null): Slip {
  const due = thrDue(member.monthMinor, member.hiredOn, member.endedOn, date);
  const gross = edits.gross ?? due.amountMinor;
  let pph21 = 0n;
  if (withStatutory(member, settings)) {
    const a = salary?.amounts;
    const base = a ? taxable(a.gross, a.employerJkk, a.employerJkm, a.employerKesehatan) : 0n;
    pph21 = pph21On(base + gross, member.ptkpStatus, settings, member.noNpwp) - pph21On(base, member.ptkpStatus, settings, member.noNpwp);
  }
  const calculated = { ...(Object.fromEntries(AMOUNTS.map((k) => [k, 0n])) as Amounts), gross: due.amountMinor, pph21 };
  return finish(member, calculated, edits, note, { part: due.months, of: 12, terCategory: null, thrReason: due.reason });
}

/** Splits a cost between the places it belongs to by weight; the parts always add up to it. */
export function splitCost(costMinor: bigint, targets: Target[]): { target: Target; amountMinor: bigint }[] {
  const weights = targets.map((t) => BigInt(Math.round(t.weight * 1000)));
  const total = weights.reduce((a, b) => a + b, 0n);
  if (total <= 0n) return [];
  let seen = 0n;
  let given = 0n;
  return targets.map((target, i) => {
    seen += weights[i]!;
    const upTo = (costMinor * seen + total / 2n) / total;
    const amountMinor = upTo - given;
    given = upTo;
    return { target, amountMinor };
  });
}

/** "4.900.000", "4,900,000" or "4900000" as minor units. Null when it is not an amount. */
export function readAmount(text: string): bigint | null {
  let t = text.trim().replace(/^(rp\.?|[a-z]{3})\s*/i, "").replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(t);
  return m ? BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0")) : null;
}

/** Edits as stored in payroll_edits: minor units as text. */
export function readEdits(raw: Record<string, string> | null | undefined, allowed: readonly AmountKey[] = AMOUNTS): Edits {
  const out: Edits = {};
  for (const k of allowed) if (/^\d+$/.test(raw?.[k] ?? "")) out[k] = BigInt(raw![k]!);
  return out;
}
