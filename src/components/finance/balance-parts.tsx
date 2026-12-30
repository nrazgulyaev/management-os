import Link from "next/link";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";
import { availableMinor, type BalanceEntryView, type OwnerBalance } from "@/features/owner-balance/balance-pure";

/** Parts of the owner's balance shown both to the finance team and in the owner's cabinet. */

/** What the balance consists of: free, waiting to be paid out, held by a dispute. */
export function BalanceBar({ balance: b, billsMinor, short }: { balance: OwnerBalance; billsMinor?: bigint | null; short?: boolean }) {
  const money = (minor: bigint) => formatMoneyMinor(minor, b.currency, { compact: short });
  const free = availableMinor(b);
  const parts = [
    { key: "free", label: short ? "Free" : "Can be withdrawn", minor: free },
    { key: "reserved", label: "Being withdrawn", minor: b.reservedMinor },
    { key: "held", label: short ? "Disputed" : "On hold, disputed", minor: b.heldMinor },
  ].filter((p) => p.minor > 0n);
  if (parts.length === 0) return null;
  const total = parts.reduce((a, p) => a + Number(p.minor), 0);
  // The mark sits on the free money: left of it is what next month's bills take.
  const mark = billsMinor && free > 0n ? Math.min(100, (Number(billsMinor) / Number(free)) * 100) : null;
  return (
    <div className="bal-bar">
      <div aria-hidden>
        {parts.map((p) => (
          <i key={p.key} data-part={p.key} style={{ flexGrow: Number(p.minor) / total }}>
            {p.key === "free" && mark !== null && <u style={{ width: `${mark}%` }} />}
          </i>
        ))}
      </div>
      <ul>
        {parts.map((p) => (
          <li key={p.key}>
            <i data-part={p.key} aria-hidden />
            {p.label} <b>{money(p.minor)}</b>
          </li>
        ))}
        {billsMinor ? (
          <li>
            <i data-part="bills" aria-hidden />
            {short ? "Next bills" : <>Next month&rsquo;s bills</>} <b>about {formatMoneyMinor(billsMinor, b.currency, { compact: true })}</b>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** Every entry with the balance it left, newest first, grouped by month. */
export function BalanceHistory({ entries, statementHref }: { entries: BalanceEntryView[]; statementHref: string }) {
  const months = [...new Set(entries.map((e) => e.date.slice(0, 7)))];
  const monthName = (m: string) =>
    new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="bal-history">
      {months.map((m) => (
        <section key={m}>
          <h3>{monthName(m)}</h3>
          <table>
            <colgroup><col className="c-day" /><col /><col className="c-amt" /><col className="c-after" /></colgroup>
            <thead className="sr-only">
              <tr><th>Date</th><th>What</th><th>Amount</th><th>Balance after</th></tr>
            </thead>
            <tbody>
              {entries.filter((e) => e.date.startsWith(m)).map((e) => (
                <tr key={e.id}>
                  <td className="day">{stayDay(e.date)}</td>
                  <td className="what">
                    {e.statementId ? <Link href={`${statementHref}/${e.statementId}`}>{e.title}</Link> : e.title}
                    {e.note && <small>{e.note}</small>}
                  </td>
                  <td className="amt" data-in={e.amountMinor > 0n ? "" : undefined}>
                    {formatMoneyMinor(e.amountMinor, e.currency, { signDisplay: "always" })}
                  </td>
                  <td className="after" data-below={e.afterMinor < 0n ? "" : undefined}><span>Balance</span> {formatMoneyMinor(e.afterMinor, e.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
