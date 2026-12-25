import { showDate } from "@/lib/display";
import {
  fmtMinorUsd,
  type InvestorStatement,
  type WithholdingSummary,
} from "@/lib/development/server/investor-statements/statement-pure";

/**
 * Shared, read-only render of an investor capital-account statement +
 * withholding summary. Pure server component; used by the investor portal
 * and the Dev OS (GP) investor page so both show identical numbers.
 */

function Section({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-6 mb-3 flex items-center gap-2.5">
      <span className="label text-[10.5px]">{children}</span>
      <span className="h-px flex-1 bg-line" aria-hidden />
    </div>
  );
}

function Num({ v }: { v: bigint }) {
  return <td className="num tnum text-right">{fmtMinorUsd(v)}</td>;
}

export function RangeForm({ from, to, action }: { from: string; to: string; action?: string }) {
  const year = from.slice(0, 4) === to.slice(0, 4) && from.endsWith("-01-01") && to.endsWith("-12-31") ? from.slice(0, 4) : "";
  return (
    <form method="get" action={action} className="flex flex-wrap items-end gap-3 text-[12.5px]">
      <label className="flex flex-col gap-1">
        <span className="label">Year</span>
        <input name="year" defaultValue={year} placeholder="2026" inputMode="numeric" maxLength={4} className="h-9 w-24 rounded-md border border-line bg-transparent px-2" />
      </label>
      <span className="pb-2 text-ink-3">or range</span>
      <label className="flex flex-col gap-1">
        <span className="label">From</span>
        <input type="date" name="from" defaultValue={year ? "" : from} className="h-9 rounded-md border border-line bg-transparent px-2" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">To</span>
        <input type="date" name="to" defaultValue={year ? "" : to} className="h-9 rounded-md border border-line bg-transparent px-2" />
      </label>
      <button type="submit" className="h-9 rounded-md border border-line px-3 font-medium">Show</button>
    </form>
  );
}

export function CapitalStatementView({
  statement: st,
  withholding: wh,
}: {
  statement: InvestorStatement;
  withholding: WithholdingSummary;
}) {
  const t = st.total.cumulativeAtClose;
  const dist = st.total.totals
    .filter((x) => x.category === "return_of_capital" || x.category === "profit_distribution")
    .reduce((a, x) => a + x.amount, BigInt(0));
  return (
    <div>
      <Section>Summary · {st.from} to {st.to} (USD)</Section>
      <table className="data w-full">
        <tbody>
          <tr><td>Opening wallet balance</td><Num v={st.total.openingBalance} /></tr>
          {st.total.totals.map((x) => (
            <tr key={x.category}><td>{x.label} <span className="text-ink-3">({x.count})</span></td><Num v={x.cashEffect} /></tr>
          ))}
          <tr className="font-semibold"><td>Closing wallet balance</td><Num v={st.total.closingBalance} /></tr>
        </tbody>
      </table>
      <p className="mt-2 text-[12px] text-ink-3">
        Cumulative to {st.to}: paid in {fmtMinorUsd(t.contributed)} · returned {fmtMinorUsd(t.returned)} · profit {fmtMinorUsd(t.profit)} · withdrawn {fmtMinorUsd(t.withdrawn)} · unreturned capital {fmtMinorUsd(t.unreturnedCapital)}.
        No fees are modelled in the capital-account ledger, so none are shown. Wallet balance = available + hold + cash bucket.
      </p>

      {st.sections.length === 0 ? (
        <p className="mt-4 text-sm text-ink-3">No wallets or capital-account activity recorded.</p>
      ) : null}
      {st.sections.map((sec) => (
        <div key={sec.key}>
          <Section>{sec.title} · {sec.commitmentCodes.join(", ")}</Section>
          <table className="data w-full">
            <thead><tr><th>Date</th><th>Entry</th><th className="text-right">Balance effect</th></tr></thead>
            <tbody>
              <tr><td>{st.from}</td><td>Opening balance</td><Num v={sec.openingBalance} /></tr>
              {sec.lines.map((l) => (
                <tr key={l.key}>
                  <td>{showDate(l.date)}</td>
                  <td>{l.description}{l.cashEffect === BigInt(0) && l.category !== "hold" ? <span className="text-ink-3"> (non-cash bucket)</span> : null}</td>
                  <Num v={l.cashEffect} />
                </tr>
              ))}
              <tr className="font-semibold"><td>{st.to}</td><td>Closing balance</td><Num v={sec.closingBalance} /></tr>
            </tbody>
          </table>
        </div>
      ))}

      <Section>Withholding summary (from the tax register)</Section>
      <p className="mb-2 text-[12.5px] text-ink-3">Distributions credited in period (return of capital + profit): {fmtMinorUsd(dist)}</p>
      {wh.groups.length === 0 ? (
        <p className="text-sm text-ink-3">
          No withholding is recorded in the tax register against this investor for the period. This reflects recorded data only; it is not a determination that no tax applies.
        </p>
      ) : (
        <table className="data w-full">
          <thead><tr><th>Tax type (as recorded)</th><th className="text-right">Rate</th><th className="text-right">Gross</th><th className="text-right">Withheld</th><th className="text-right">Net</th></tr></thead>
          <tbody>
            {wh.groups.map((g) => (
              <tr key={g.taxTypeName}>
                <td>{g.taxTypeName} <span className="text-ink-3">({g.count})</span></td>
                <td className="num tnum text-right">{Number(g.ratePercent).toFixed(2)}%</td>
                <Num v={g.grossUsdMinor} /><Num v={g.withheldUsdMinor} /><Num v={g.netUsdMinor} />
              </tr>
            ))}
            <tr className="font-semibold"><td colSpan={2}>Total</td><Num v={wh.grossUsdMinor} /><Num v={wh.withheldUsdMinor} /><Num v={wh.netUsdMinor} /></tr>
          </tbody>
        </table>
      )}
      <p className="mt-3 rounded-md border border-line-soft px-3 py-2 text-[12px] text-ink-3">
        Summary prepared from the withholding register. It is not an official DJP / e-Bupot bukti potong and carries no e-Bupot number. Rates and tax types are shown as recorded; no tax law is applied. Consult your tax adviser for filing.
      </p>
    </div>
  );
}
