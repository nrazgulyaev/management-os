import { addMonths } from "./month-pure";

/** Lines of one month beside the months before it. One currency at a time, never added up. No I/O. */

export interface LedgerRow {
  id: string;
  date: string;
  kind: string;
  villaId: string | null;
  place: string;
  description: string;
  amountMinor: bigint;
  currency: string;
}
export interface LedgerPart {
  key: string;
  amountMinor: bigint;
  count: number;
}

/** The currencies in use, the busiest first. */
export function currenciesOf(rows: { currency: string }[]): string[] {
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.currency, (count.get(r.currency) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

function parts(rows: LedgerRow[], keyOf: (r: LedgerRow) => string): LedgerPart[] {
  const by = new Map<string, LedgerPart>();
  for (const r of rows) {
    const p = by.get(keyOf(r)) ?? { key: keyOf(r), amountMinor: 0n, count: 0 };
    by.set(p.key, { ...p, amountMinor: p.amountMinor + r.amountMinor, count: p.count + 1 });
  }
  return [...by.values()].sort((a, b) => (a.amountMinor === b.amountMinor ? a.key.localeCompare(b.key) : a.amountMinor > b.amountMinor ? -1 : 1));
}

export function ledgerMonth(rows: LedgerRow[], month: string, currency: string) {
  const mine = rows.filter((r) => r.currency === currency);
  const total = (ym: string) => mine.reduce((s, r) => (r.date.startsWith(ym) ? s + r.amountMinor : s), 0n);
  const list = mine.filter((r) => r.date.startsWith(month));
  return {
    list,
    totalMinor: total(month),
    beforeMinor: total(addMonths(month, -1)),
    months: Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((ym) => ({ month: ym, amountMinor: total(ym) })),
    byKind: parts(list, (r) => r.kind),
    byPlace: parts(list, (r) => r.place),
  };
}

export interface ReserveMove {
  place: string;
  villaId: string | null;
  kind: string;
  move: "contribution" | "release" | "adjustment";
  amountMinor: bigint;
  currency: string;
  date: string;
}
/** A release is written as a positive sum and lowers the reserve. */
export const signedMove = (m: Pick<ReserveMove, "move" | "amountMinor">) => (m.move === "release" ? -m.amountMinor : m.amountMinor);

export interface ReservePlace {
  place: string;
  villaId: string | null;
  currency: string;
  totalMinor: bigint;
  last: string;
  kinds: { kind: string; amountMinor: bigint }[];
}
/** What is put aside now, place by place. */
export function reservePlaces(moves: ReserveMove[]): ReservePlace[] {
  const by = new Map<string, ReservePlace>();
  for (const m of moves) {
    const key = `${m.place}|${m.currency}`;
    const p = by.get(key) ?? { place: m.place, villaId: m.villaId, currency: m.currency, totalMinor: 0n, last: m.date, kinds: [] };
    by.set(key, p);
    p.totalMinor += signedMove(m);
    if (m.date > p.last) p.last = m.date;
    const k = p.kinds.find((x) => x.kind === m.kind);
    if (k) k.amountMinor += signedMove(m);
    else p.kinds.push({ kind: m.kind, amountMinor: signedMove(m) });
  }
  for (const p of by.values()) p.kinds.sort((a, b) => (b.amountMinor > a.amountMinor ? 1 : -1));
  return [...by.values()].sort((a, b) => a.place.localeCompare(b.place, "en", { numeric: true }) || a.currency.localeCompare(b.currency));
}
