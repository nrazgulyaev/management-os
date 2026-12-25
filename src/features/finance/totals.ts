import { formatMoneyMinor } from "@/lib/money";

type Amount = { amountMinor: bigint; currency: string };

/** Totals per currency, the largest list first: amounts in different currencies are never added up. */
export function totalsByCurrency(rows: Amount[]): Amount[] {
  const sums = new Map<string, { amountMinor: bigint; n: number }>();
  for (const r of rows) {
    const s = sums.get(r.currency) ?? { amountMinor: 0n, n: 0 };
    sums.set(r.currency, { amountMinor: s.amountMinor + r.amountMinor, n: s.n + 1 });
  }
  return [...sums].sort((a, b) => b[1].n - a[1].n).map(([currency, s]) => ({ currency, amountMinor: s.amountMinor }));
}

/** "IDR 218.0M", or "IDR 218.0M + $1,200.00" when there are two currencies. */
export function showTotals(rows: Amount[], none = "0"): string {
  const totals = totalsByCurrency(rows);
  return totals.length === 0 ? none : totals.map((t) => formatMoneyMinor(t.amountMinor, t.currency, { compact: true })).join(" + ");
}
