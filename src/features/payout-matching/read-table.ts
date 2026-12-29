/** A chosen file to a table of text cells. Runs where the file is (the browser). */
import { LIMITS } from "./pure";

export type TableResult = { ok: true; table: string[][] } | { ok: false; error: string };

/** `keepBlankRows` leaves empty rows in place, so row numbers match the ones the person sees. */
export async function readTable(fileName: string, bytes: ArrayBuffer, keepBlankRows = false): Promise<TableResult> {
  if (bytes.byteLength > LIMITS.fileBytes) return { ok: false, error: "The file is larger than 4 MB. Export a shorter period." };
  const head = new Uint8Array(bytes.slice(0, 4));
  const zipped = head[0] === 0x50 && head[1] === 0x4b;
  const oldExcel = head[0] === 0xd0 && head[1] === 0xcf;
  let table: string[][];
  try {
    table = zipped || oldExcel || /\.xlsx?$/i.test(fileName) ? await sheetTable(bytes) : await csvTable(bytes, head, keepBlankRows);
  } catch {
    return { ok: false, error: "The file could not be read. Upload it as a CSV or XLSX file." };
  }
  const filled = (r: string[]) => r.some((c) => c.trim());
  table = keepBlankRows ? table.slice(0, table.findLastIndex(filled) + 1) : table.filter(filled);
  if (table.length < 2) return { ok: false, error: "The file has no rows." };
  if (table.length > LIMITS.rows + 15) return { ok: false, error: `The file has more than ${LIMITS.rows} rows. Export a shorter period.` };
  const chars = table.reduce((s, r) => s + r.reduce((n, c) => n + c.length + 3, 0), 0);
  if (chars > LIMITS.totalChars || table.some((r) => r.length > LIMITS.columns || r.some((c) => c.length > LIMITS.cell))) {
    return { ok: false, error: "The file is too wide or has very long cells. Export only the columns you need." };
  }
  return { ok: true, table };
}

async function csvTable(bytes: ArrayBuffer, head: Uint8Array, keepBlankRows: boolean): Promise<string[][]> {
  const encoding = head[0] === 0xff && head[1] === 0xfe ? "utf-16le" : head[0] === 0xfe && head[1] === 0xff ? "utf-16be" : "utf-8";
  const text = new TextDecoder(encoding).decode(bytes);
  const mod = await import("papaparse");
  const Papa = (mod as unknown as { default?: typeof mod }).default ?? mod;
  return Papa.parse<string[]>(text, { skipEmptyLines: keepBlankRows ? false : "greedy", delimitersToGuess: [",", ";", "\t", "|"] }).data.map((r) => r.map(String));
}

/** The first sheet. Dates become YYYY-MM-DD and numbers keep at most two decimals. */
async function sheetTable(bytes: ArrayBuffer): Promise<string[][]> {
  const loaded = await import("xlsx");
  // The number-format helpers are on the default export in some builds only.
  const XLSX = (loaded as unknown as { default?: typeof loaded }).default ?? loaded;
  const book = XLSX.read(new Uint8Array(bytes), { type: "array", cellNF: true, sheetRows: LIMITS.rows + 20 });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet?.["!ref"]) return [];
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const columns = Math.min(range.e.c, range.s.c + LIMITS.columns);
  const table: string[][] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: string[] = [];
    for (let c = range.s.c; c <= columns; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (!cell || cell.v === undefined) row.push("");
      else if (cell.t === "n" && cell.z && XLSX.SSF.is_date(String(cell.z))) {
        const d = XLSX.SSF.parse_date_code(cell.v as number);
        row.push(`${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`);
      } else if (cell.t === "n") row.push(Number.isInteger(cell.v) ? String(cell.v) : (cell.v as number).toFixed(2));
      else row.push(String(cell.v));
    }
    table.push(row);
  }
  return table;
}
