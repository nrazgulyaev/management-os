/**
 * Taxes on a stay and guest registration fields. No database, no rates: every
 * figure comes from what the company typed in.
 */

export const CALCS = {
  percent: "Percent of the price",
  per_night: "Fixed amount per night",
  per_person: "Fixed amount per person, per stay",
  per_person_night: "Fixed amount per person, per night",
} as const;
export type Calc = keyof typeof CALCS;

export const BASES = {
  accommodation: "Price of the stay",
  accommodation_fees: "Price of the stay plus the cleaning fee",
} as const;

export const ROUNDING_RULE =
  "Each tax is rounded per booking to the nearest 0.01, halves up. A month is the sum of those rounded amounts. Percent taxes included in the price are taken out of it together: price × rate ÷ (100 + all included rates).";

export interface TaxRule {
  id: string;
  name: string;
  calc: Calc;
  percent: string | null;
  amountMinor: bigint | null;
  currency: string | null;
  base: keyof typeof BASES;
  included: boolean;
  countChildren: boolean;
  validFrom: string;
  validTo: string | null;
  villaIds: string[] | null;
}

export interface Stay {
  villaId: string;
  checkIn: string;
  nights: number;
  adults: number | null;
  children: number | null;
  currency: string;
  priceMinor: bigint;
  cleaningMinor: bigint;
}

export interface TaxLine {
  ruleId: string;
  name: string;
  included: boolean;
  /** Null for a fixed amount: it has no base. */
  baseMinor: bigint | null;
  taxMinor: bigint;
}

const SCALE = 1_000_000n;
const HUNDRED = 100n * SCALE;

/** "7.5" → 7500000n. Null unless above 0, at most 100, at most 6 decimals. */
export function percentScaled(percent: string): bigint | null {
  const m = /^(\d{1,3})(?:\.(\d{1,6}))?$/.exec(percent.trim());
  if (!m) return null;
  const v = BigInt(m[1]) * SCALE + BigInt((m[2] ?? "").padEnd(6, "0"));
  return v > 0n && v <= HUNDRED ? v : null;
}

const halfUp = (num: bigint, den: bigint) => (num * 2n + den) / (den * 2n);

/** A numeric(14,2) string from the database → minor units, exactly. */
export function numericToMinor(v: string | null): bigint {
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec((v ?? "0").trim());
  if (!m) throw new Error("not a money value");
  const minor = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -minor : minor;
}

export function ruleApplies(rule: TaxRule, stay: Pick<Stay, "villaId" | "checkIn">): boolean {
  if (rule.villaIds && !rule.villaIds.includes(stay.villaId)) return false;
  return stay.checkIn >= rule.validFrom && (rule.validTo === null || stay.checkIn <= rule.validTo);
}

/** Taxes of one stay. `problems` = what could not be calculated, never guessed. */
export function stayTaxes(stay: Stay, rules: TaxRule[]): { lines: TaxLine[]; problems: string[] } {
  const on = rules.filter((r) => ruleApplies(r, stay));
  const includedRates = on.reduce((s, r) => s + (r.included && r.calc === "percent" ? (percentScaled(r.percent ?? "") ?? 0n) : 0n), 0n);
  const lines: TaxLine[] = [];
  const problems: string[] = [];
  for (const r of on) {
    const line = { ruleId: r.id, name: r.name, included: r.included };
    if (r.calc === "percent") {
      const p = percentScaled(r.percent ?? "");
      if (p === null) {
        problems.push(`${r.name}: the percent is not valid`);
        continue;
      }
      const baseMinor = stay.priceMinor + (r.base === "accommodation_fees" ? stay.cleaningMinor : 0n);
      lines.push({ ...line, baseMinor, taxMinor: halfUp(baseMinor * p, r.included ? HUNDRED + includedRates : HUNDRED) });
      continue;
    }
    if (r.currency !== stay.currency) {
      problems.push(`${r.name}: set in ${r.currency}, the booking is in ${stay.currency}`);
      continue;
    }
    let persons = 1n;
    if (r.calc !== "per_night") {
      const n = (stay.adults ?? 0) + (r.countChildren ? (stay.children ?? 0) : 0);
      if (stay.adults === null || n <= 0) {
        problems.push(`${r.name}: the booking has no number of guests`);
        continue;
      }
      persons = BigInt(n);
    }
    const nights = r.calc === "per_person" ? 1n : BigInt(stay.nights);
    lines.push({ ...line, baseMinor: null, taxMinor: (r.amountMinor ?? 0n) * persons * nights });
  }
  return { lines, problems };
}

export interface ReportStay extends Stay {
  bookingCode: string;
  villaName: string;
  checkOut: string;
}

export interface VillaRow {
  villaName: string;
  currency: string;
  stays: number;
  nights: number;
  priceMinor: bigint;
  cleaningMinor: bigint;
  taxes: { ruleId: string; name: string; included: boolean; stays: number; baseMinor: bigint | null; taxMinor: bigint }[];
}

export function monthReport(stays: ReportStay[], rules: TaxRule[]) {
  const byVilla = new Map<string, VillaRow>();
  const bookings: (ReportStay & { lines: TaxLine[] })[] = [];
  const problems: { bookingCode: string; text: string }[] = [];
  for (const s of stays) {
    // An owner's own stay or a free night must not get a fee by accident.
    if (s.priceMinor <= 0n) {
      problems.push({ bookingCode: s.bookingCode, text: "No price on the booking, so it is not counted" });
      continue;
    }
    const { lines, problems: p } = stayTaxes(s, rules);
    p.forEach((text) => problems.push({ bookingCode: s.bookingCode, text }));
    bookings.push({ ...s, lines });
    const key = `${s.villaId}|${s.currency}`;
    const v = byVilla.get(key) ?? { villaName: s.villaName, currency: s.currency, stays: 0, nights: 0, priceMinor: 0n, cleaningMinor: 0n, taxes: [] };
    v.stays += 1;
    v.nights += s.nights;
    v.priceMinor += s.priceMinor;
    v.cleaningMinor += s.cleaningMinor;
    for (const l of lines) {
      let t = v.taxes.find((x) => x.ruleId === l.ruleId);
      if (!t) v.taxes.push((t = { ruleId: l.ruleId, name: l.name, included: l.included, stays: 0, baseMinor: l.baseMinor === null ? null : 0n, taxMinor: 0n }));
      t.stays += 1;
      t.taxMinor += l.taxMinor;
      if (t.baseMinor !== null && l.baseMinor !== null) t.baseMinor += l.baseMinor;
    }
    byVilla.set(key, v);
  }
  const villas = [...byVilla.values()].sort((a, b) => a.villaName.localeCompare(b.villaName) || a.currency.localeCompare(b.currency));
  const totals = new Map<string, { name: string; currency: string; included: boolean; taxMinor: bigint }>();
  for (const v of villas) {
    for (const t of v.taxes) {
      const key = `${t.ruleId}|${v.currency}`;
      const sum = totals.get(key) ?? { name: t.name, currency: v.currency, included: t.included, taxMinor: 0n };
      sum.taxMinor += t.taxMinor;
      totals.set(key, sum);
    }
  }
  return { villas, totals: [...totals.values()], bookings, problems };
}

/** "2027-04" → its first day and the first day of the next month. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return { from: `${month}-01`, to: mo === 12 ? `${y + 1}-01-01` : `${m[1]}-${String(mo + 1).padStart(2, "0")}-01` };
}

// ── guest registration ───────────────────────────────────────────────────────

export const GUEST_FIELDS = {
  fullName: "Full name",
  nationality: "Nationality",
  idType: "Document type",
  idNumber: "Document number",
  dateOfBirth: "Date of birth",
  arrivalDate: "Arrival",
  departureDate: "Departure",
} as const;
export type GuestField = keyof typeof GUEST_FIELDS;
export const GUEST_FIELD_KEYS = Object.keys(GUEST_FIELDS) as GuestField[];

export const ID_TYPES = { passport: "Passport", kitas: "KITAS", ktp: "KTP" } as const;

/** Which of the fields the company asks for are still empty. */
export function missingFields(guest: Partial<Record<GuestField, string | null>>, required: string[]): GuestField[] {
  return GUEST_FIELD_KEYS.filter((f) => required.includes(f) && !guest[f]?.trim());
}

export const maskedNumber = (last4: string | null) => (last4 ? `•••• ${last4}` : "");

/** Two real dates, in order, at most a year apart. */
export function periodOf(from: string, to: string): { from: string; to: string } | null {
  const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
  if (!real(from) || !real(to) || to < from) return null;
  return Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) <= 366 * 86_400_000 ? { from, to } : null;
}
