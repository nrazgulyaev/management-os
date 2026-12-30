import { toCsv } from "@/lib/export/csv";
import type { Cell } from "./reports";

const major = (minor: bigint) => Number(minor) / 100;

/** Amounts go in as numbers, so the accountant's sheet can add them up. */
export function reportCsv(r: { columns: string[]; rows: Cell[][] }): string {
  // The byte order mark makes Excel read names in any alphabet correctly.
  return `\uFEFF${toCsv(r.columns, r.rows.map((row) => row.map((c) => (typeof c === "bigint" ? major(c) : c))))}`;
}

export async function reportWorkbook(sheets: { name: string; columns: string[]; rows: Cell[][] }[]): Promise<Uint8Array> {
  const loaded = await import("xlsx");
  const XLSX = (loaded as unknown as { default?: typeof loaded }).default ?? loaded;
  const book = XLSX.utils.book_new();
  for (const s of sheets) {
    const sheet = XLSX.utils.aoa_to_sheet([
      s.columns,
      // Text is written as text: a description that starts with "=" does not become a formula.
      ...s.rows.map((row) => row.map((c) => (typeof c === "bigint" ? { t: "n" as const, v: major(c), z: "#,##0.00" } : c === null ? "" : c))),
    ]);
    sheet["!cols"] = s.columns.map((name, i) => ({ wch: Math.min(48, Math.max(name.length, ...s.rows.map((r) => (typeof r[i] === "bigint" ? 18 : String(r[i] ?? "").length))) + 2) }));
    if (s.rows.length) sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: s.rows.length, c: s.columns.length - 1 } }) };
    XLSX.utils.book_append_sheet(book, sheet, s.name);
  }
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
}
