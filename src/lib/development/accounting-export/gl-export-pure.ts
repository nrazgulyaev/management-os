/**
 * Pure builders for accounting-system journal CSV exports. No DB, no I/O.
 * Amounts are BIGINT minor units (/100 for every currency in this codebase).
 */

export type ExportSystem = "xero" | "jurnal";

export interface ExportLine {
  accountCode: string;
  accountName: string;
  debitMinor: bigint;
  creditMinor: bigint;
  lineMemo: string | null;
}

export interface ExportEntry {
  id: string;
  entryDate: string; // YYYY-MM-DD
  memo: string | null;
  currency: string;
  lines: ExportLine[];
}

export type ExportMap = Record<string, { code: string; name?: string | null }>;

export function minorToDecimal2(minor: bigint): string {
  const neg = minor < 0n;
  const a = neg ? -minor : minor;
  const s = a.toString().padStart(3, "0");
  return `${neg ? "-" : ""}${s.slice(0, -2)}.${s.slice(-2)}`;
}

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
const row = (cells: string[]) => cells.map(csvCell).join(",");

/** Spreadsheet formula-injection guard for free text. */
function safeText(v: string | null | undefined): string {
  const t = (v ?? "").replace(/[\r\n]+/g, " ").trim();
  return /^[=+\-@\t]/.test(t) ? `'${t}` : t;
}

export function ddmmyyyy(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Entry reference used as the journal number / narration key. */
export function journalRef(id: string): string {
  return `JE-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export function entryTotals(e: ExportEntry): { debit: bigint; credit: bigint } {
  let debit = 0n;
  let credit = 0n;
  for (const l of e.lines) {
    debit += l.debitMinor;
    credit += l.creditMinor;
  }
  return { debit, credit };
}

/** Distinct our-account codes used by the entries that have no mapping (sorted). */
export function findUnmapped(entries: ExportEntry[], map: ExportMap): { code: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const e of entries) {
    for (const l of e.lines) {
      const m = map[l.accountCode];
      if (!m || !m.code.trim()) seen.set(l.accountCode, l.accountName);
    }
  }
  return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, name]) => ({ code, name }));
}

export class UnbalancedJournalError extends Error {
  constructor(public readonly ref: string, public readonly debit: bigint, public readonly credit: bigint) {
    super(`Journal ${ref} is not balanced (debit ${minorToDecimal2(debit)} vs credit ${minorToDecimal2(credit)}).`);
  }
}

function assertBalanced(entries: ExportEntry[]) {
  for (const e of entries) {
    const t = entryTotals(e);
    if (t.debit !== t.credit) throw new UnbalancedJournalError(journalRef(e.id), t.debit, t.credit);
  }
}

/**
 * Xero "Manual Journal" import (Accounting > Manual journals > Import).
 * Columns per Xero's template: *Narration, *Date, Description, *AccountCode,
 * *TaxRate, *Amount, TrackingName1, TrackingOption1, TrackingName2,
 * TrackingOption2. Assumptions:
 *  - Rows sharing the same Narration + Date form ONE journal, so each entry
 *    gets a unique narration "JE-XXXXXXXX <memo>".
 *  - Amount is signed: debit positive, credit negative; each journal sums to 0.
 *  - Date is DD/MM/YYYY (Xero reads the organisation's date format; adjust if
 *    your Xero org uses another).
 *  - TaxRate is "Tax Exempt" for every line (we post gross; apply tax in Xero).
 *  - Xero manual journals are in the organisation's base currency; the caller
 *    exports ONE currency at a time.
 */
export const XERO_HEADER = [
  "*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount",
  "TrackingName1", "TrackingOption1", "TrackingName2", "TrackingOption2",
] as const;

export function buildXeroCsv(entries: ExportEntry[], map: ExportMap): string {
  assertBalanced(entries);
  const out = [row([...XERO_HEADER])];
  for (const e of entries) {
    const narration = safeText(`${journalRef(e.id)} ${e.memo ?? ""}`).slice(0, 255);
    for (const l of e.lines) {
      const amount = l.debitMinor > 0n ? l.debitMinor : -l.creditMinor;
      out.push(row([
        narration, ddmmyyyy(e.entryDate), safeText(l.lineMemo ?? e.memo), map[l.accountCode]!.code,
        "Tax Exempt", minorToDecimal2(amount), "", "", "", "",
      ]));
    }
  }
  return out.join("\r\n") + "\r\n";
}

/**
 * Generic Jurnal.id-compatible journal CSV. VERIFY WITH YOUR JURNAL IMPORT
 * TEMPLATE: Jurnal's import layout can differ per plan/version, so these
 * columns are an assumption, not Jurnal's published schema. Assumed columns:
 * Journal No, Transaction Date (DD/MM/YYYY), Memo, Account Code, Account Name,
 * Debit, Credit, Line Description, Currency. One row per line; rows with the
 * same Journal No form one balanced journal.
 */
export const JURNAL_HEADER = [
  "Journal No", "Transaction Date", "Memo", "Account Code", "Account Name",
  "Debit", "Credit", "Line Description", "Currency",
] as const;

export function buildJurnalCsv(entries: ExportEntry[], map: ExportMap): string {
  assertBalanced(entries);
  const out = [row([...JURNAL_HEADER])];
  for (const e of entries) {
    for (const l of e.lines) {
      const m = map[l.accountCode]!;
      out.push(row([
        journalRef(e.id), ddmmyyyy(e.entryDate), safeText(e.memo), m.code, safeText(m.name ?? l.accountName),
        l.debitMinor > 0n ? minorToDecimal2(l.debitMinor) : "0.00",
        l.creditMinor > 0n ? minorToDecimal2(l.creditMinor) : "0.00",
        safeText(l.lineMemo), e.currency,
      ]));
    }
  }
  return out.join("\r\n") + "\r\n";
}

export function buildExportCsv(system: ExportSystem, entries: ExportEntry[], map: ExportMap): string {
  return system === "xero" ? buildXeroCsv(entries, map) : buildJurnalCsv(entries, map);
}
