/** Reading an expense table (a Google Sheet or a file) into lines a person checks before saving. No I/O. */
import { detectDateOrder, parseAmount, parseDay, type DateOrder } from "@/features/payout-matching/pure";
import type { Bearer } from "./expense-types";

export const SHEET_LIMITS = { rows: 3000, columns: 60, cell: 500 };

export const SHEET_FIELDS = {
  date: "Date",
  amount: "Amount",
  description: "What for",
  villa: "Villa",
  type: "Kind of expense",
  currency: "Currency",
  bearer: "Who pays",
} as const;
export type SheetField = keyof typeof SHEET_FIELDS;

/** `skip` leaves the row out; the others name the complex or the rental pool it belongs to. */
export type NoVilla = "skip" | `pool:${string}` | `shared:${string}` | `company:${string}`;

export type SheetFieldColumns = Partial<Record<SheetField, number>>;

export interface SheetSettings {
  /** Field to column number. */
  columns: SheetFieldColumns;
  currency: string;
  dateOrder: DateOrder | null;
  /** For rows that do not say who pays. */
  bearer: Bearer;
  noVilla: NoVilla;
  /** A villa name of the sheet that is not in the system, to the villa's id. */
  villaNames: Record<string, string>;
}

/** Address of a Google Sheet to its id and tab. Nothing else is ever fetched. */
export function parseSheetLink(link: string): { sheetId: string; gid: string } | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  const id = url.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,120})(?:\/|$)/)?.[1];
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com" || !id || id === "e") return null;
  const gid = url.hash.match(/gid=(\d{1,12})/)?.[1] ?? url.searchParams.get("gid") ?? "0";
  return /^\d{1,12}$/.test(gid) ? { sheetId: id, gid } : null;
}

const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s_.\-–·/()#№:]+/g, " ").trim();

const HEADERS: [SheetField, RegExp][] = [
  ["date", /^(date|tanggal|tgl|дата|day|paid on|payment date)\b|^дата/],
  ["currency", /^(currency|ccy|mata uang)$|^валюта/],
  ["villa", /^(villa|unit|property|vila|rumah|villa name|unit code)\b|^(вилла|объект|юнит)/],
  ["bearer", /^(who pays|paid by|bearer|charge to|ditanggung|dibayar oleh)|^(кто платит|за чей сч|плательщик)/],
  ["type", /^(category|type|kind|kategori|jenis|expense type)\b|^(категория|статья|тип|вид)/],
  ["amount", /^(amount|total|sum|cost|price|jumlah|nominal|biaya|harga|expense|idr|usd|rp)\b|^(сумма|стоимость|итого|расход)/],
  ["description", /^(description|details?|item|comment|note|notes|what for|keterangan|uraian|deskripsi|purpose|name)\b|^(описание|комментарий|назначение|наименование|что|примечание)/],
];

export function guessColumns(header: string[]): SheetSettings["columns"] {
  const out: SheetSettings["columns"] = {};
  const used = new Set<number>();
  for (const [field, words] of HEADERS) {
    const i = header.findIndex((h, n) => !used.has(n) && words.test(plain(h)));
    if (i >= 0) {
      out[field] = i;
      used.add(i);
    }
  }
  return out;
}

/** The row near the top that names the most columns: many sheets open with a title. */
export function findHeader(table: string[][]): number {
  let best = 0;
  let score = 0;
  table.slice(0, 15).forEach((row, i) => {
    const n = Object.keys(guessColumns(row)).length;
    if (n > score) [best, score] = [i, n];
  });
  return best;
}

const CURRENCIES = ["IDR", "USD", "EUR", "AUD", "SGD", "GBP"];
export function readCurrency(text: string): string | null {
  const t = text.trim().toUpperCase();
  if (!t) return null;
  if (/\bRP\b|^RP|RUPIAH/.test(t)) return "IDR";
  if (/A\$|AU\$/.test(t)) return "AUD";
  if (/S\$/.test(t)) return "SGD";
  const code = CURRENCIES.find((c) => t.includes(c));
  return code ?? (t.includes("€") ? "EUR" : t.includes("£") ? "GBP" : t.includes("$") ? "USD" : null);
}

export function guessSettings(table: string[][], projectId: string | null): SheetSettings {
  const at = findHeader(table);
  const header = table[at] ?? [];
  const columns = guessColumns(header);
  const rows = table.slice(at + 1, at + 200);
  const sample = columns.amount === undefined ? [] : rows.map((r) => r[columns.amount!] ?? "");
  const written = [columns.amount === undefined ? "" : header[columns.amount] ?? "", ...sample].map(readCurrency).find(Boolean);
  const order = columns.date === undefined ? null : detectDateOrder(rows.map((r) => r[columns.date!] ?? ""));
  return {
    columns,
    currency: written ?? "IDR",
    dateOrder: order === "mdy" ? "mdy" : "dmy",
    bearer: "owner",
    noVilla: projectId ? `company:${projectId}` : "skip",
    villaNames: {},
  };
}

/** True when every numeric date could be read both ways, so the person has to say which it is. */
export function datesUnclear(table: string[][], column: number | undefined): boolean {
  if (column === undefined) return false;
  return detectDateOrder(table.slice(findHeader(table) + 1).map((r) => r[column] ?? "")) === "ambiguous";
}

/** "1,5 jt" and "250rb" are how amounts are written on site. */
export function readAmount(raw: string): bigint | null {
  const m = raw.trim().match(/^(?:rp\.?\s*)?(-?\d{1,6}(?:[.,]\d{1,3})?)\s*(jt|juta|mln|млн|rb|ribu|k|тыс)\.?$/i);
  if (!m) return parseAmount(raw);
  const [whole, fraction = ""] = m[1]!.replace(",", ".").split(".");
  const zeros = /^(rb|ribu|k|тыс)$/i.test(m[2]!) ? 3 : 6;
  const minor = BigInt(whole!.replace("-", "") + fraction.padEnd(zeros, "0") + "00");
  return whole!.startsWith("-") ? -minor : minor;
}

const OTHER_MONTHS: [RegExp, string][] = [
  [/\bmei\b|(?<![а-я])ма[йя](?![а-я])/i, "May"], [/\bagu(s(tus)?)?\b/i, "Aug"], [/\bokt(ober)?\b/i, "Oct"], [/\bdes(ember)?\b/i, "Dec"],
  [/янв[а-я]*/i, "Jan"], [/фев[а-я]*/i, "Feb"], [/мар[а-я]*/i, "Mar"], [/апр[а-я]*/i, "Apr"], [/июн[а-я]*/i, "Jun"], [/июл[а-я]*/i, "Jul"],
  [/авг[а-я]*/i, "Aug"], [/сен[а-я]*/i, "Sep"], [/окт[а-я]*/i, "Oct"], [/ноя[а-я]*/i, "Nov"], [/дек[а-я]*/i, "Dec"],
];
export function readDate(raw: string, order: DateOrder | null): string | null {
  let s = raw.trim();
  for (const [word, month] of OTHER_MONTHS) s = s.replace(word, month);
  // 05-Nov-26 → 05-Nov-2026
  s = s.replace(/^(\d{1,2}[ -][A-Za-z]{3,9}\.?[ -])(\d{2})$/, "$120$2");
  return parseDay(s, order);
}

const TYPE_WORDS: [string, RegExp][] = [
  ["electricity", /electric|listrik|\bpln\b|token|электр/],
  ["internet", /internet|wi ?fi|indihome|интернет/],
  ["water", /\bwater\b|\bair\b(?! con)|pdam|вода/],
  ["gas", /\bgas\b|elpiji|\blpg\b|газ/],
  ["laundry", /laundry|cuci|прачеч|стирк/],
  ["cleaning", /clean|kebersihan|уборк|клининг/],
  ["pool", /pool|kolam|бассейн/],
  ["garden", /garden|taman|kebun|(^| )сад/],
  ["pest_control", /pest|hama|rayap|насеком/],
  ["linen_replacement", /linen|sprei|бель/],
  ["towel_replacement", /towel|handuk|полотен/],
  ["toiletries", /toiletr|amenit|sabun|мыло/],
  ["renovation", /renov|ремонт под|реновац/],
  ["repair", /repair|perbaikan|\bservis\b|ремонт|починк/],
  ["maintenance", /mainten|perawatan|\bac\b|обслуж/],
  ["staff_allocation", /staff|salary|gaji|upah|зарплат|персонал/],
  ["security", /security|satpam|keamanan|охран/],
  ["software", /software|subscription|langganan|подписк/],
  ["marketing", /marketing|\bads?\b|iklan|реклам/],
  ["transport", /transport|fuel|bensin|petrol|taxi|driver|транспорт|бензин/],
  ["utilities", /utilit|коммунал/],
];
/** A known kind when the words say so; else the sheet's own word, so nothing is lost. */
export function readType(category: string, description: string): string {
  const from = (text: string) => TYPE_WORDS.find(([, re]) => re.test(plain(text)))?.[0];
  if (category.trim()) {
    const own = plain(category).replace(/ /g, "_").slice(0, 40);
    return from(category) ?? (own.length >= 2 ? own : "other");
  }
  return from(description) ?? "other";
}

function readBearer(text: string): Bearer | null {
  const t = plain(text);
  if (!t) return null;
  if (/rental pool|^pool$|пул/.test(t)) return "pool";
  if (/shared|bersama|all owners|общ/.test(t)) return "shared";
  if (/owner|pemilik|собственник|владел/.test(t)) return "owner";
  return /company|management|perusahaan|manajemen|\bwe\b|\bus\b|компани|(^| )мы( |$)/.test(t) ? "company" : null;
}

export interface SheetVilla {
  id: string;
  projectId: string;
  code: string;
  name: string | null;
}

/** The villa whose code or name is written in the cell; null when none or more than one fits. */
export function findVilla(text: string, villas: SheetVilla[]): SheetVilla | null {
  const t = plain(text);
  if (!t) return null;
  const tight = (s: string) => plain(s).replace(/ /g, "");
  const exact = villas.filter((v) => tight(v.code) === tight(t) || (v.name && tight(v.name) === tight(t)));
  if (exact.length) return exact.length === 1 ? exact[0]! : null;
  const words = ` ${t.replace(/\bvill?a\b|вилла/g, " ").replace(/\s+/g, " ").trim()} `;
  if (!words.trim()) return null;
  const part = villas.filter((v) =>
    [v.code, v.name ?? ""].some((n) => {
      const own = plain(n).replace(/\bvill?a\b/g, " ").replace(/\s+/g, " ").trim();
      return own.length > 0 && (own === words.trim() || (own.length > 2 && words.includes(` ${own} `)));
    }),
  );
  return part.length === 1 ? part[0]! : null;
}

export interface SheetLine {
  /** Row number as the person sees it in the sheet. */
  rowNo: number;
  date: string;
  amountMinor: bigint;
  currency: string;
  description: string;
  type: string;
  villaId: string | null;
  projectId: string;
  villaPoolId: string | null;
  bearer: Bearer;
  /** The row as written. Equal rows get a counter, so two real equal costs both count. */
  identity: string;
}

export interface SheetPlan {
  lines: SheetLine[];
  /** Rows that cannot be read, with the reason. They are not saved. */
  problems: { rowNo: number; text: string; reason: string }[];
  /** Rows left out on purpose. */
  skipped: number;
  /** Villa names of the sheet that match no villa. */
  unknownVillas: string[];
}

export interface SheetPools {
  list: { id: string; projectId: string }[];
  /** The pool a villa was in on a day. */
  of: (villaId: string, day: string) => string | null;
}

export function planSheet(table: string[][], s: SheetSettings, villas: SheetVilla[], projectIds: string[], pools: SheetPools = { list: [], of: () => null }): SheetPlan {
  const plan: SheetPlan = { lines: [], problems: [], skipped: 0, unknownVillas: [] };
  const at = findHeader(table);
  const seen = new Map<string, number>();
  const cell = (row: string[], f: SheetField) => (s.columns[f] === undefined ? "" : (row[s.columns[f]!] ?? "").trim());

  table.slice(at + 1).forEach((row, i) => {
    if (!row.some((c) => c.trim())) return;
    const rowNo = at + i + 2;
    const raw = { date: cell(row, "date"), amount: cell(row, "amount"), description: cell(row, "description"), villa: cell(row, "villa"), type: cell(row, "type") };
    const text = [raw.date, raw.villa, raw.description || raw.type, raw.amount].filter(Boolean).join(" · ").slice(0, 160);
    const problem = (reason: string) => plan.problems.push({ rowNo, text, reason });

    // A total, a heading or a blank line inside the table.
    if (!raw.amount || (!raw.date && /^(sub ?)?(total|jumlah|итого|всего)/.test(plain(row.find((c) => c.trim()) ?? "")))) {
      plan.skipped++;
      return;
    }
    const amountMinor = readAmount(raw.amount);
    if (amountMinor === null) return void problem("The amount cannot be read");
    if (amountMinor === 0n) return void plan.skipped++;
    const date = readDate(raw.date, s.dateOrder);
    if (!date) return void problem(raw.date ? "The date cannot be read" : "No date");

    let villa: SheetVilla | null = null;
    if (raw.villa) {
      villa = findVilla(raw.villa, villas) ?? villas.find((v) => v.id === s.villaNames[raw.villa]) ?? null;
      if (!villa) {
        if (!plan.unknownVillas.includes(raw.villa)) plan.unknownVillas.push(raw.villa);
        return void problem(`No villa called "${raw.villa}"`);
      }
    }
    let bearer = readBearer(cell(row, "bearer")) ?? s.bearer;
    let projectId = villa?.projectId ?? null;
    let villaPoolId: string | null = null;
    if (!villa) {
      if (s.noVilla === "skip") return void plan.skipped++;
      const [who, place] = s.noVilla.split(":") as [Bearer, string];
      projectId = who === "pool" ? (pools.list.find((p) => p.id === place)?.projectId ?? null) : projectIds.includes(place) ? place : null;
      if (who === "pool" && projectId) villaPoolId = place;
      bearer = who;
    } else if (bearer === "pool") {
      villaPoolId = pools.of(villa.id, date);
      if (!villaPoolId) return void problem(`${villa.code} was not in a rental pool on that day`);
    }
    if (!projectId) return void problem("Choose the complex for rows without a villa");

    const currency = readCurrency(cell(row, "currency")) ?? readCurrency(raw.amount) ?? s.currency;
    const written = [date, plain(raw.villa), plain(raw.type), plain(raw.description), currency, amountMinor.toString()].join("|");
    const n = (seen.get(written) ?? 0) + 1;
    seen.set(written, n);
    const type = readType(raw.type, raw.description);
    plan.lines.push({
      rowNo, date, amountMinor, currency, type, projectId, villaPoolId, bearer,
      villaId: bearer === "shared" || bearer === "pool" ? null : (villa?.id ?? null),
      description: (raw.description || raw.type || "Expense").slice(0, 280),
      identity: n === 1 ? written : `${written}|${n}`,
    });
  });
  return plan;
}
