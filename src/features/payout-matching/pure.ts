/** Reading a platform's payout report and comparing its lines with bookings. No I/O. */

export const PLATFORMS = {
  airbnb: { name: "Airbnb", channels: ["airbnb"] },
  booking_com: { name: "Booking.com", channels: ["booking", "booking_com"] },
  agoda: { name: "Agoda", channels: ["agoda"] },
  trip_com: { name: "Trip.com", channels: ["trip_com"] },
  expedia: { name: "Expedia", channels: ["expedia"] },
  vrbo: { name: "Vrbo", channels: ["vrbo"] },
  other: { name: "Other platform", channels: [] as string[] },
} as const;
export type Platform = keyof typeof PLATFORMS;
export const PLATFORM_KEYS = Object.keys(PLATFORMS) as [Platform, ...Platform[]];
export const platformName = (p: string) => PLATFORMS[p as Platform]?.name ?? p;

const KNOWN_CHANNELS = new Set<string>(Object.values(PLATFORMS).flatMap((p) => [...p.channels]));
/** A booking of one platform is never matched with another platform's report. */
export function sameSideOfSale(platform: Platform, channelKey: string | null): boolean {
  if (platform === "other" || !channelKey || !KNOWN_CHANNELS.has(channelKey)) return true;
  return (PLATFORMS[platform].channels as readonly string[]).includes(channelKey);
}

export const LIMITS = { fileBytes: 4 * 1024 * 1024, rows: 5000, columns: 80, cell: 500, totalChars: 3_000_000 };

// ── values ───────────────────────────────────────────────────────────────────

/**
 * Money text to minor units. A separator followed by three digits separates thousands
 * ("1.500.000", "1,500"), one or two digits are decimals; nothing is rounded away.
 */
export function parseAmount(raw: string): bigint | null {
  let s = raw.replace(/[\s\u00a0\u202f']/g, "").replace(/[\u2212\u2013]/g, "-");
  s = s.replace(/^([+-]?)\(?(?:IDR|USD|EUR|AUD|SGD|GBP|JPY|CNY|Rp\.?|US\$|A\$|S\$|[$€£¥])/i, "$1").replace(/(?:IDR|USD|EUR|AUD|SGD|GBP|JPY|CNY)\)?$/i, "");
  let negative = false;
  if (s.startsWith("(") || s.endsWith(")")) {
    negative = true;
    s = s.replace(/^\(|\)$/g, "");
  }
  if (s.startsWith("-") || s.endsWith("-")) {
    negative = true;
    s = s.replace(/^-|-$/g, "");
  } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^\d[\d.,]*$/.test(s) || !/\d$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  let whole = s;
  let fraction = "";
  if (last >= 0) {
    const tail = s.slice(last + 1);
    const sep = s[last];
    const mixed = s.includes(sep === "." ? "," : ".");
    const once = s.indexOf(sep) === last;
    if (once && (mixed || tail.length !== 3 || /^0[.,]/.test(s))) {
      whole = s.slice(0, last);
      fraction = tail;
    }
  }
  const groups = whole.split(/[.,]/);
  if (groups.length > 1 && (new Set(whole.match(/[.,]/g)).size > 1 || groups[0].length > 3 || groups.slice(1).some((g) => g.length !== 3))) return null;
  if (!/^\d{0,2}0*$/.test(fraction) || groups.join("").length > 15) return null;
  const minor = BigInt(groups.join("") + fraction.slice(0, 2).padEnd(2, "0"));
  return negative ? -minor : minor;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export type DateOrder = "dmy" | "mdy";

function iso(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && y <= 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

/** A calendar date as written in a report. `order` matters only for 03/04/2027 styles. */
export function parseDay(raw: string, order: DateOrder | null): string | null {
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[ T,].*)?$/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const use = a > 12 ? "dmy" : b > 12 ? "mdy" : a === b ? "dmy" : order;
    return use === "dmy" ? iso(y, b, a) : use === "mdy" ? iso(y, a, b) : null;
  }
  const named = (month: string, day: string, year: string) => {
    const i = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
    return i < 0 ? null : iso(+year, i + 1, +day);
  };
  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3,9})\.?[ -](\d{4})/);
  if (m) return named(m[2], m[1], m[3]);
  m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})/);
  return m ? named(m[1], m[2], m[3]) : null;
}

/** Which order the numeric dates of a file are written in; null when no value shows it. */
export function detectDateOrder(values: string[]): DateOrder | null | "ambiguous" {
  let dmy = false;
  let mdy = false;
  let unclear = false;
  for (const v of values) {
    const m = v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:\D|$)/);
    if (!m) continue;
    if (+m[1] > 12) dmy = true;
    else if (+m[2] > 12) mdy = true;
    else if (+m[1] !== +m[2]) unclear = true;
  }
  if (dmy && !mdy) return "dmy";
  if (mdy && !dmy) return "mdy";
  return unclear || (dmy && mdy) ? "ambiguous" : null;
}

export const normalCode = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** Exact, with cents only when there are some: totals on screen add up to the last unit. */
export function money(minor: bigint, currency: string): string {
  const abs = minor < 0n ? -minor : minor;
  const cents = abs % 100n;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const tail = cents !== 0n || !["IDR", "JPY"].includes(currency) ? `.${cents.toString().padStart(2, "0")}` : "";
  return `${minor < 0n ? "-" : ""}${currency} ${whole}${tail}`;
}

export function decimalText(minor: bigint): string {
  const abs = minor < 0n ? -minor : minor;
  return `${minor < 0n ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** A `numeric(14,2)` column as the database returns it, to minor units. */
export function numericToMinor(value: string | null): bigint {
  const m = (value ?? "0").match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!m) throw new Error("Unreadable amount in a booking.");
  const minor = BigInt(m[2] + (m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -minor : minor;
}

// ── columns ──────────────────────────────────────────────────────────────────

export const FIELDS = [
  { key: "code", label: "Reservation code", required: true },
  { key: "amount", label: "Amount paid to you (with minus for money taken back)", required: true },
  { key: "currency", label: "Currency", required: false },
  { key: "payoutRef", label: "Payout reference", required: false },
  { key: "paidOn", label: "Payout date", required: false },
  { key: "checkIn", label: "Check-in", required: false },
  { key: "checkOut", label: "Check-out", required: false },
  { key: "listing", label: "Listing or property name", required: false },
  { key: "gross", label: "Price before commission", required: false },
  { key: "commission", label: "Commission", required: false },
  { key: "tax", label: "Tax", required: false },
  { key: "type", label: "Line type", required: false },
] as const;
export type Field = (typeof FIELDS)[number]["key"];

export interface Mapping {
  /** Field -> column header as written in the file. */
  columns: Partial<Record<Field, string>>;
  /** Used when the file has no currency column. */
  currency: string;
  dateOrder: DateOrder | null;
  /** Line types that are not lines of their own (totals, bank transfers). */
  skipTypes: string[];
}

/**
 * A first guess from ordinary English words, for the person to check. No platform's
 * column set is known to us from a public official page, so none is applied by itself.
 */
export function guessColumns(headers: string[]): Partial<Record<Field, string>> {
  const rules: Record<Field, RegExp> = {
    code: /(confirmation|reservation|booking).*(code|number|id|ref)|^(reservation|booking) ?#?$/i,
    amount: /^(amount|net amount|net|payout amount)$/i,
    currency: /currency/i,
    payoutRef: /(payout|remittance|payment).*(id|number|ref)/i,
    paidOn: /(payout|payment|remittance|paid).*date|^date$/i,
    checkIn: /check.?in|arrival|start date/i,
    checkOut: /check.?out|departure|end date/i,
    listing: /listing|property|villa/i,
    gross: /gross/i,
    commission: /commission|host fee|service fee/i,
    tax: /\btax|vat/i,
    type: /^(type|line type|transaction type)$/i,
  };
  const out: Partial<Record<Field, string>> = {};
  const used = new Set<string>();
  for (const { key } of FIELDS) {
    const hit = headers.find((h) => h && !used.has(h) && rules[key].test(h.trim()));
    if (hit) {
      out[key] = hit;
      used.add(hit);
    }
  }
  return out;
}

/** The header is the first of the widest rows near the top: some exports open with a title. */
export function headerRow(table: string[][]): number {
  let best = 0;
  let width = 0;
  table.slice(0, 15).forEach((row, i) => {
    const filled = row.filter((c) => c.trim()).length;
    if (filled > width) [best, width] = [i, filled];
  });
  return best;
}

export interface ReportLine {
  rowNo: number;
  code: string;
  kindLabel: string | null;
  listing: string | null;
  checkIn: string | null;
  checkOut: string | null;
  paidOn: string | null;
  payoutRef: string | null;
  payoutKey: string;
  currency: string;
  amountMinor: bigint;
  grossMinor: bigint | null;
  commissionMinor: bigint | null;
  taxMinor: bigint | null;
  raw: Record<string, string>;
}

export type ReadResult =
  | { ok: true; lines: ReportLine[]; skippedEmpty: number; skippedType: number }
  | { ok: false; error: string };

/** Nothing is dropped silently: one unreadable row refuses the whole file. */
export function readReport(table: string[][], mapping: Mapping): ReadResult {
  const at = headerRow(table);
  const headers = (table[at] ?? []).map((h) => h.trim());
  const col = (f: Field) => {
    const name = mapping.columns[f];
    return name ? headers.indexOf(name) : -1;
  };
  for (const f of FIELDS) {
    const name = mapping.columns[f.key];
    if (name && col(f.key) < 0) return { ok: false, error: `The file has no column "${name}". Choose the columns again.` };
    if (f.required && !name) return { ok: false, error: `Choose the column for: ${f.label}.` };
  }
  if (col("payoutRef") < 0 && col("paidOn") < 0) return { ok: false, error: "Choose the payout reference or the payout date, so payouts can be told apart." };

  const body = table.slice(at + 1);
  const cell = (row: string[], f: Field) => (col(f) < 0 ? "" : (row[col(f)] ?? "").trim());
  const dateValues = body.flatMap((r) => [cell(r, "paidOn"), cell(r, "checkIn"), cell(r, "checkOut")]);
  const found = detectDateOrder(dateValues);
  if (found === "ambiguous" && !mapping.dateOrder) return { ok: false, error: "The dates can be read two ways. Choose whether the day or the month comes first." };
  const order: DateOrder | null = found === "dmy" || found === "mdy" ? found : mapping.dateOrder;

  const skip = new Set(mapping.skipTypes.map((s) => s.toLowerCase()));
  const lines: ReportLine[] = [];
  const problems: string[] = [];
  let skippedEmpty = 0;
  let skippedType = 0;
  body.forEach((row, i) => {
    const rowNo = at + i + 2;
    const type = cell(row, "type");
    const amountText = cell(row, "amount");
    if (type && skip.has(type.toLowerCase())) return void skippedType++;
    if (!amountText) return void skippedEmpty++;
    const bad = (what: string, value: string) => void problems.push(`row ${rowNo}: ${what} "${value.slice(0, 40)}"`);
    const amount = parseAmount(amountText);
    if (amount === null) return bad("amount", amountText);
    const optionalAmount = (f: Field) => {
      const v = cell(row, f);
      if (!v) return null;
      const n = parseAmount(v);
      if (n === null) bad(f, v);
      return n;
    };
    const day = (f: Field) => {
      const v = cell(row, f);
      if (!v) return null;
      const d = parseDay(v, order);
      if (!d) bad("date", v);
      return d;
    };
    const currency = (cell(row, "currency") || amountText.match(/IDR|USD|EUR|AUD|SGD|GBP|JPY|CNY/i)?.[0] || mapping.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return bad("currency", currency);
    const payoutRef = cell(row, "payoutRef").slice(0, 120) || null;
    const paidOn = day("paidOn");
    lines.push({
      rowNo,
      code: normalCode(cell(row, "code")).slice(0, 80),
      kindLabel: type.slice(0, 80) || null,
      listing: cell(row, "listing").slice(0, 200) || null,
      checkIn: day("checkIn"),
      checkOut: day("checkOut"),
      paidOn,
      payoutRef,
      payoutKey: payoutRef ? `ref:${payoutRef}` : paidOn ? `date:${paidOn}` : "none",
      currency,
      amountMinor: amount,
      grossMinor: optionalAmount("gross"),
      commissionMinor: optionalAmount("commission"),
      taxMinor: optionalAmount("tax"),
      raw: Object.fromEntries(headers.flatMap((h, c) => (h && row[c]?.trim() ? [[h, row[c].trim()]] : []))),
    });
  });
  if (problems.length) {
    const more = problems.length > 5 ? ` and ${problems.length - 5} more` : "";
    return { ok: false, error: `Nothing was saved. These could not be read: ${problems.slice(0, 5).join("; ")}${more}.` };
  }
  if (!lines.length) return { ok: false, error: "No rows with an amount were found in this file." };
  return { ok: true, lines, skippedEmpty, skippedType };
}

/** Two equal lines in one file are two payments; the same line in a later file is the same one. */
export function lineKeys(lines: ReportLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = JSON.stringify([l.payoutKey, l.code, l.currency, l.amountMinor.toString()]);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `${base}#${n}`;
  });
}

// ── matching ─────────────────────────────────────────────────────────────────

export const REASONS = {
  amount_differs: "Amount differs",
  commission_differs: "Commission differs",
  currency_differs: "Currency differs",
  paid_twice: "Paid twice",
  cancelled_but_paid: "Cancelled but paid",
  money_taken_back: "Money taken back",
  booking_not_found: "Booking not found",
  several_bookings: "Several bookings have this code",
  adjustment_no_booking: "Adjustment without a booking",
} as const;
export type Reason = keyof typeof REASONS;
export const reasonName = (r: string) => REASONS[r as Reason] ?? r;

export interface BookingFacts {
  status: string;
  currency: string;
  grossMinor: bigint;
  channelFeeMinor: bigint;
}
/** What the platform should pay for a booking: its price less its commission. */
export const expectedPayout = (b: BookingFacts) => b.grossMinor - b.channelFeeMinor;

export interface JudgedLine {
  id: string;
  amountMinor: bigint;
  commissionMinor: bigint | null;
  currency: string;
}
export interface Verdict {
  reasons: Reason[];
  expectedMinor: bigint | null;
  differenceMinor: bigint | null;
}

const within = (a: bigint, b: bigint, tolerance: bigint) => (a > b ? a - b : b - a) <= tolerance;

/** All lines that point at one booking, oldest payout first. */
export function judgeBooking(lines: JudgedLine[], booking: BookingFacts, tolerance: (currency: string) => bigint): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  const tol = tolerance(booking.currency);
  const expected = expectedPayout(booking);
  const payments: JudgedLine[] = [];
  for (const l of lines) {
    if (l.currency !== booking.currency) out.set(l.id, { reasons: ["currency_differs"], expectedMinor: null, differenceMinor: null });
    else if (booking.status === "cancelled") {
      const reasons: Reason[] = l.amountMinor > tol ? ["cancelled_but_paid"] : l.amountMinor < -tol ? ["money_taken_back"] : [];
      out.set(l.id, { reasons, expectedMinor: 0n, differenceMinor: l.amountMinor });
    } else if (l.amountMinor < 0n) out.set(l.id, { reasons: ["money_taken_back"], expectedMinor: null, differenceMinor: l.amountMinor });
    else payments.push(l);
  }
  const total = payments.reduce((s, l) => s + l.amountMinor, 0n);
  // Several payments that together make the price are parts of one payout.
  const complete = within(total, expected, tol);
  const twice = !complete && payments.length > 1 && total > expected && payments[0].amountMinor >= expected - tol;
  payments.forEach((l, i) => {
    const reasons: Reason[] = [];
    let difference = 0n;
    if (twice) {
      difference = i === 0 ? l.amountMinor - expected : l.amountMinor;
      if (i > 0) reasons.push("paid_twice");
      else if (!within(l.amountMinor, expected, tol)) reasons.push("amount_differs");
    } else {
      difference = total - expected;
      if (!complete) reasons.push("amount_differs");
    }
    if (payments.length === 1 && l.commissionMinor !== null) {
      const commission = l.commissionMinor < 0n ? -l.commissionMinor : l.commissionMinor;
      if (!within(commission, booking.channelFeeMinor, tol)) reasons.push("commission_differs");
    }
    out.set(l.id, { reasons, expectedMinor: expected, differenceMinor: difference });
  });
  return out;
}

export function judgeUnlinked(line: { code: string; amountMinor: bigint }, matches: number): Reason {
  if (matches > 1) return "several_bookings";
  return !line.code || line.amountMinor < 0n ? "adjustment_no_booking" : "booking_not_found";
}

export interface Candidate {
  id: string;
  checkOut: string;
  currency: string;
  expectedMinor: bigint;
  /** Villa name and unit code. */
  villaWords: string[];
}

/** One booking with the same arrival that also agrees on amount or villa; otherwise no guess. */
export function suggestBooking(
  line: { checkOut: string | null; amountMinor: bigint; currency: string; listing: string | null },
  sameArrival: Candidate[],
  tolerance: bigint,
): string | null {
  if (line.amountMinor <= 0n) return null;
  const listing = ` ${(line.listing ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const scored = sameArrival
    .filter((c) => !line.checkOut || c.checkOut === line.checkOut)
    .map((c) => ({
      id: c.id,
      score:
        (c.currency === line.currency && within(c.expectedMinor, line.amountMinor, tolerance) ? 1 : 0) +
        (c.villaWords.some((w) => w.trim().length > 1 && listing.includes(` ${w.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `)) ? 1 : 0),
    }))
    .filter((c) => c.score > 0);
  const top = Math.max(0, ...scored.map((c) => c.score));
  const best = scored.filter((c) => c.score === top);
  return best.length === 1 ? best[0].id : null;
}

// ── totals and export ────────────────────────────────────────────────────────

export interface Totals {
  total: bigint;
  matched: bigint;
  differences: bigint;
  unmatched: bigint;
  lines: number;
  open: number;
}
export const noTotals = (): Totals => ({ total: 0n, matched: 0n, differences: 0n, unmatched: 0n, lines: 0, open: 0 });

export function addTotals(t: Totals, status: "matched" | "difference" | "unmatched", amount: bigint, lines = 1, open = 0): Totals {
  t[status === "difference" ? "differences" : status] += amount;
  t.total += amount;
  t.lines += lines;
  t.open += open;
  return t;
}

/** A spreadsheet must show text from a file as text, never run it. */
function textCell(v: string): string {
  const flat = v.replace(/[\r\n\t]+/g, " ");
  const safe = /^\s*[=+\-@]/.test(flat) ? `'${flat}` : flat;
  return `"${safe.replace(/"/g, '""')}"`;
}

export interface ExportRow {
  platform: string;
  payout: string;
  paidOn: string | null;
  code: string;
  bookingCode: string | null;
  reasons: string[];
  currency: string;
  amountMinor: bigint;
  expectedMinor: bigint | null;
  differenceMinor: bigint | null;
  state: string;
  note: string | null;
}

export function differencesCsv(rows: ExportRow[]): string {
  const head = ["Platform", "Payout", "Paid on", "Reservation code", "Booking", "Reason", "Currency", "Paid", "Expected", "Difference", "State", "Note"];
  const num = (n: bigint | null) => (n === null ? "" : decimalText(n));
  const body = rows.map((r) =>
    [
      textCell(platformName(r.platform)), textCell(r.payout), r.paidOn ?? "", textCell(r.code), textCell(r.bookingCode ?? ""),
      textCell(r.reasons.map(reasonName).join("; ")), textCell(r.currency), num(r.amountMinor), num(r.expectedMinor), num(r.differenceMinor),
      textCell(r.state), textCell(r.note ?? ""),
    ].join(","),
  );
  return [head.join(","), ...body].join("\r\n") + "\r\n";
}
