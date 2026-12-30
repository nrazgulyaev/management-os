/** What was spent, on what, for which villa, and what changed since the month before. No I/O. */
import { addMonths } from "@/features/finance/month-pure";
import type { Bearer } from "./expense-types";

export interface ExpenseRow {
  id: string;
  date: string;
  type: string;
  description: string;
  amountMinor: bigint;
  currency: string;
  villaId: string | null;
  villaCode: string | null;
  projectName: string | null;
  poolName: string | null;
  bearer: Bearer;
  fromSheet: boolean;
  fromPayroll: boolean;
}

export interface Slice {
  key: string;
  amountMinor: bigint;
  count: number;
  /** 0 to 1, of what was spent. */
  share: number;
}

function slices(rows: ExpenseRow[], keyOf: (r: ExpenseRow) => string): Slice[] {
  const sums = new Map<string, { amountMinor: bigint; count: number }>();
  for (const r of rows) {
    const s = sums.get(keyOf(r)) ?? { amountMinor: 0n, count: 0 };
    sums.set(keyOf(r), { amountMinor: s.amountMinor + r.amountMinor, count: s.count + 1 });
  }
  const spent = [...sums.values()].reduce((t, s) => (s.amountMinor > 0n ? t + s.amountMinor : t), 0n);
  return [...sums]
    .map(([key, s]) => ({ key, ...s, share: spent > 0n && s.amountMinor > 0n ? Number((s.amountMinor * 10000n) / spent) / 10000 : 0 }))
    .sort((a, b) => (a.amountMinor === b.amountMinor ? a.key.localeCompare(b.key) : a.amountMinor > b.amountMinor ? -1 : 1));
}

export interface Change {
  type: string;
  nowMinor: bigint;
  usualMinor: bigint;
}

/**
 * One currency only: rupiah and dollars are never added up. `rows` holds the chosen month
 * and the ones before it.
 */
export function analyseExpenses(rows: ExpenseRow[], month: string, currency: string) {
  const mine = rows.filter((r) => r.currency === currency);
  const of = (ym: string) => mine.filter((r) => r.date.startsWith(ym));
  const total = (list: ExpenseRow[]) => list.reduce((s, r) => s + r.amountMinor, 0n);
  const now = of(month);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((ym) => ({ month: ym, amountMinor: total(of(ym)) }));

  // Compared with the average of the three months before, over those that had any expense at all.
  const before = [1, 2, 3].map((n) => of(addMonths(month, -n))).filter((l) => l.length > 0);
  const byType = slices(now, (r) => r.type);
  const changes: Change[] = before.length
    ? byType
        .map((s) => ({ type: s.key, nowMinor: s.amountMinor, usualMinor: total(before.flat().filter((r) => r.type === s.key)) / BigInt(before.length) }))
        .filter((c) => c.usualMinor > 0n && c.nowMinor * 10n >= c.usualMinor * 13n)
        .sort((a, b) => (b.nowMinor - b.usualMinor > a.nowMinor - a.usualMinor ? 1 : -1))
        .slice(0, 3)
    : [];
  return {
    totalMinor: total(now),
    usualMinor: before.length ? total(before.flat()) / BigInt(before.length) : null,
    months,
    byType,
    byVilla: slices(now, (r) => r.villaCode ?? ""),
    byBearer: slices(now, (r) => r.bearer),
    changes,
  };
}
