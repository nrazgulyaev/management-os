import { FigureStrip } from "@/components/dashboard/work-page";
import { money, type Totals } from "@/features/payout-matching/pure";

const lines = (n: number) => (n === 1 ? "1 line" : `${n} lines`);

/** Paid by the platform = agrees + differs + no booking, to the last unit. */
export function TotalsStrip({ currency, totals }: { currency: string; totals: Totals }) {
  const bare = (v: bigint) => money(v, currency).replace(`${currency} `, "");
  return (
    <FigureStrip
      lead={{ label: `Paid by platforms, ${currency}`, value: bare(totals.total), sub: totals.open ? `${lines(totals.lines)}, ${totals.open} to check` : `${lines(totals.lines)}, all checked` }}
      rest={[
        { label: "Agrees with the booking", value: bare(totals.matched), tone: totals.matched > 0n ? "ok" : undefined },
        { label: "Something differs", value: bare(totals.differences), tone: totals.differences !== 0n ? "warn" : undefined },
        { label: "No booking found", value: bare(totals.unmatched), tone: totals.unmatched !== 0n ? "danger" : undefined },
      ]}
    />
  );
}
