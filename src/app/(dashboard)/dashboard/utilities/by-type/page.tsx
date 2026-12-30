import Link from "next/link";
import { RevenueLine } from "@/components/dashboard/overview-v3/overview-top";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { monthName } from "@/features/finance/month-pure";
import { sumsSaid } from "@/features/guest-services/service-words";
import { loadUtilities, sums, usual } from "@/features/utilities/overview";
import { formatPct, lastNMonthKeys } from "@/features/utilities/rollup-pure";
import { billSaid, isOpenBill, KIND_KEYS, kindName, usedMore } from "@/features/utilities/words";
import { formatMoneyMinor } from "@/lib/money";

export const metadata = { title: "Utilities by kind" };
export const dynamic = "force-dynamic";

export default async function UtilitiesByType() {
  const { accounts, today, openBills } = await loadUtilities(6);
  // Bills of this month are still coming in, so the line stops at the last full month.
  const months = lastNMonthKeys(7, new Date(`${today}T00:00:00Z`)).slice(0, 6);
  const kinds = KIND_KEYS.map((kind) => {
    const list = accounts.filter((a) => a.utilityType === kind);
    const bills = list.flatMap((a) => a.bills);
    // The line needs one currency; the one with most bills is drawn.
    const count = new Map<string, number>();
    for (const b of bills) count.set(b.currency, (count.get(b.currency) ?? 0) + 1);
    const currency = [...count].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
    const byMonth = months.map((m) => bills.filter((b) => b.currency === currency && b.dueDate.startsWith(m)).reduce((s, b) => s + (b.amountMinor ?? 0), 0));
    const drawn = byMonth.filter((n) => n > 0).length >= 2;
    const [before, now] = byMonth.slice(-2) as [number, number];
    return {
      kind,
      list,
      currency,
      byMonth,
      drawn,
      change: before > 0 && now > 0 ? (now - before) / before : null,
      open: bills.filter(isOpenBill),
      sharpest: list.filter((a) => a.jump).sort((x, y) => y.jump!.pct - x.jump!.pct)[0],
      companies: [...new Set(list.map((a) => a.providerName).filter(Boolean))].join(", "),
    };
  }).filter((k) => k.list.length > 0);
  const drawn = kinds.filter((k) => k.drawn);
  const rest = kinds.filter((k) => !k.drawn);
  const cost = (list: typeof accounts) => list.reduce((s, a) => s + (a.averageMonthlyCostMinor ?? 0), 0);
  const top = [...kinds].sort((x, y) => cost(y.list) - cost(x.list))[0];
  const thisMonth = accounts.flatMap((a) => a.thisMonth);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/utilities", label: "Utilities" }} title="Costs by kind" lead="Bills of the last six full months, by the day they had to be paid." />
      {kinds.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No accounts yet" actions={<Link href="/dashboard/utilities/accounts/new" className="btn btn-primary">Add the first account</Link>}>
          Add accounts and their bills to see how the costs change from month to month.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Bills this month", value: thisMonth.length === 0 ? "None yet" : sumsSaid(sums(thisMonth)), sub: `Usually ${sumsSaid(usual(accounts))}` }}
            rest={[
              { label: "Still to pay", value: openBills.length, sub: openBills.length === 0 ? "Everything is paid" : sumsSaid(sums(openBills)) },
              ...(top ? [{ label: "Most goes on", value: kindName(top.kind), sub: `${sumsSaid(usual(top.list))} in a usual month` }] : []),
            ]}
          />
          <div className="ut-kinds">
            {drawn.map((k) => {
              const late = k.open.filter((b) => billSaid(b, today).label === "Late").length;
              return (
                <section key={k.kind} className="work-card">
                  <div className="head">
                    <h2>{kindName(k.kind)}</h2>
                    <span className="n">{k.list.length}</span>
                    <div className="aside">
                      <Link href={`/dashboard/utilities/accounts#${k.kind}`}>Accounts</Link>
                    </div>
                  </div>
                  <div className="ut-total">
                    <b>{sumsSaid(usual(k.list))}</b>
                    <span>a usual month{k.companies && `, ${k.companies}`}</span>
                    {k.change !== null && Math.abs(k.change) >= 0.05 && <StateDot tone={k.change >= 0.15 ? "danger" : k.change > 0 ? "warn" : "ok"}>{`${formatPct(k.change)} in ${monthName(months.at(-1)!).split(" ")[0]}`}</StateDot>}
                  </div>
                  <RevenueLine
                    topLabel="most"
                    ariaLabel={`${kindName(k.kind)} bills by month`}
                    pad={false}
                    data={months.flatMap((m, i) => (k.byMonth[i]! > 0 ? [{ label: monthName(m, "short"), value: k.byMonth[i]!, display: formatMoneyMinor(k.byMonth[i]!, k.currency!, { compact: true }) }] : []))}
                  />
                  {(k.open.length > 0 || k.sharpest) && (
                    <p className="ut-foot">
                      {k.open.length > 0 && (
                        <Link href="/dashboard/utilities/payments">
                          {k.open.length} to pay{late > 0 && `, ${late} late`}
                        </Link>
                      )}
                      {k.sharpest && (
                        <Link href={`/dashboard/utilities/accounts/${k.sharpest.id}`}>
                          {`${k.sharpest.place}: ${usedMore(k.sharpest.jump!).toLowerCase()}`}
                        </Link>
                      )}
                    </p>
                  )}
                </section>
              );
            })}
          </div>
          {rest.length > 0 && (
            <WorkCard title="Too few bills to compare" note="A line appears after bills of two months.">
              <ul className="money-lines">
                {rest.map((k) => (
                  <li key={k.kind}>
                    <div>
                      <b>
                        <Link href={`/dashboard/utilities/accounts#${k.kind}`}>{kindName(k.kind)}</Link>
                      </b>
                      <small>{k.companies || "No company written down"}</small>
                    </div>
                    <span>{usual(k.list).length === 0 ? "No usual cost" : `${sumsSaid(usual(k.list))} a month`}</span>
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
