import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { MonthAddButton, MonthSteps } from "@/components/finance/month-forms";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listOwnerStatements, listStatementPeriods } from "@/features/finance/services";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { MONTH_STATE, freeMonths, leftToDo, liveStatements, sentOf } from "./_month";

export const metadata = { title: "Months" };
export const dynamic = "force-dynamic";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export default async function PeriodsPage() {
  const [periods, statements, me] = await Promise.all([listStatementPeriods(), listOwnerStatements(), getCurrentUserContext()]);
  const canAdd = hasPermission(me, "finance.write");
  const canClose = hasPermission(me, "finance.close_period");
  const free = freeMonths(periods);
  const add = canAdd && free.months.length > 0 && <MonthAddButton {...free} />;
  const today = baliDate();
  const next = periods.filter((p) => p.periodEnd < today && (p.status === "open" || p.status === "closing")).at(-1);
  const nextList = next ? liveStatements(statements, next.id) : [];
  const left = leftToDo(nextList);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance", label: "Finance" }} title="Months" lead="Close a month once every owner has their statement. After that nobody can change its income and costs." actions={add} />
      {periods.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No months yet" actions={add}>
          Add the first month you do the books for. Statements of owners are made month by month.
        </WorkEmpty>
      ) : (
        <>
          {next && (
            <section className="month-next">
              <div>
                <p>Next to close</p>
                <h2>{next.label}</h2>
                <span>
                  {nextList.length === 0
                    ? "No statements were made for this month."
                    : left
                      ? `${left}.`
                      : `All ${plural(nextList.length, "statement")} went to the owners.`}
                </span>
              </div>
              <div className="go">
                <Link href={`/dashboard/finance/periods/${next.id}`} className="btn btn-secondary">
                  Look at the month
                </Link>
                {canClose && nextList.length > 0 && !left && <MonthSteps id={next.id} month={next.label} status={next.status} />}
              </div>
            </section>
          )}
          <WorkCard title="All months" count={periods.length}>
            <ul className="stays months">
              {periods.map((p) => {
                const list = liveStatements(statements, p.id);
                return (
                  <li key={p.id}>
                    <div className="who">
                      <Link href={`/dashboard/finance/periods/${p.id}`}>{p.label}</Link>
                      <small>
                        {stayDay(p.periodStart)} to {stayDay(p.periodEnd)}
                      </small>
                    </div>
                    <span className="said">{list.length === 0 ? "No statements" : `${sentOf(list)} of ${plural(list.length, "statement")} sent`}</span>
                    <StateDot tone={MONTH_STATE[p.status].tone}>
                      {MONTH_STATE[p.status].words}
                      {p.status === "closed" && p.closedAt ? ` ${stayDay(baliDate(new Date(p.closedAt)))}` : ""}
                    </StateDot>
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
