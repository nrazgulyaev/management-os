import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { CabinetGate } from "@/components/keystone/cabinet-gate";
import { requireOrgId } from "@/features/auth/require-org";
import { expenseTypeName } from "@/features/expenses/expense-types";
import { ourProfit, type ProfitLine } from "@/features/finance/management-pnl-queries";
import { addMonths, monthName, readMonth } from "@/features/finance/month-pure";
import { requireCabinetAccess } from "@/features/keystone/access";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Our profit" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/management-pnl";
const SHOWN = 8;
const short = (minor: bigint) => formatMoneyMinor(minor, "IDR", { compact: true });
const sum = (lines: ProfitLine[]) => lines.reduce((s, l) => s + l.amountMinor, 0n);

const plain = (minor: bigint) => short(minor).replace(/IDR\s/, "");

function Bars({ lines, more, extra }: { lines: ProfitLine[]; more: string; extra?: ProfitLine }) {
  const top = [...lines, ...(extra ? [extra] : [])].reduce((m, l) => (l.amountMinor > m ? l.amountMinor : m), 1n);
  // One line over the limit is shown itself: "1 more" would take the same room.
  const shown = lines.length <= SHOWN + 1 ? lines : lines.slice(0, SHOWN);
  const rest = lines.slice(shown.length);
  return (
    <ul className="cost-bars profit-bars">
      {[...shown, ...(extra ? [extra] : [])].map((l) => (
        <li key={l.key}>
          <span>
            <u style={{ width: `${Math.max(1.5, Number((l.amountMinor * 1000n) / top) / 10)}%` }} aria-hidden />
            <span>
              {l.label} {l.note && <small>{l.note}</small>}
            </span>
            <b>{short(l.amountMinor)}</b>
          </span>
        </li>
      ))}
      {rest.length > 0 && (
        <li>
          <span>
            <span>
              {rest.length} more {more}
            </span>
            <b>{short(sum(rest))}</b>
          </span>
        </li>
      )}
    </ul>
  );
}

export default async function OurProfitPage({ searchParams }: { searchParams: Promise<{ month?: string; period?: string }> }) {
  const { allowed } = await requireCabinetAccess("finance");
  if (!allowed) return <CabinetGate cabinet="Finance" />;
  const sp = await searchParams;
  const month = readMonth(sp.month ?? sp.period?.slice(0, 7), addMonths(baliDate().slice(0, 7), -1));
  const p = await ourProfit(await requireOrgId(), month);
  const costs = p.costs.map((c) => ({ ...c, label: expenseTypeName(c.label) }));
  const salaries = sum(p.salaries);
  const earned = sum(p.fees) + sum(p.cleanings);
  const spent = salaries + sum(costs);
  const profit = earned - spent;
  const share = earned > 0n ? Math.round(Number((profit * 1000n) / earned) / 10) : null;
  const empty = p.months.every((m) => m.earnedMinor === 0n && m.spentMinor === 0n);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Our profit"
        lead="What our own company keeps: our part of the owners' income, less our salaries and costs. None of these costs are charged to owners."
      />
      <DbStatusNotice />
      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Month">
          <Link href={`${PATH}?month=${addMonths(month, -1)}`} aria-label="Previous month">
            <ChevronLeft width={18} height={18} aria-hidden />
          </Link>
          <Link href={PATH} title="Go to the last month">
            {monthName(month)}
          </Link>
          <Link href={`${PATH}?month=${addMonths(month, 1)}`} aria-label="Next month">
            <ChevronRight width={18} height={18} aria-hidden />
          </Link>
        </nav>
      </div>
      {empty ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="Nothing to count yet"
          actions={
            <Link href="/dashboard/finance/statements" className="btn btn-primary">
              Owner statements
            </Link>
          }
        >
          Our part comes from owner statements, salaries come from payroll, and other costs are the expenses marked as paid by our company.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: `${profit < 0n ? "Loss" : "Profit"} in ${monthName(month)}`, value: plain(profit), sub: share === null ? "IDR. Nothing earned yet" : `IDR. ${share}% of what we earned` }}
            rest={[
              { label: "We earned", value: short(earned), sub: p.drafts ? `${p.drafts} of ${p.statements} statements not approved` : `from ${p.statements} ${p.statements === 1 ? "statement" : "statements"}` },
              { label: "Salaries", value: short(salaries), sub: p.salaries.length ? `${p.salaries.length} ${p.salaries.length === 1 ? "person" : "people"}` : "no payroll this month" },
              { label: "Other costs", value: short(sum(costs)), sub: "paid by our company" },
            ]}
          />
          {p.otherCurrencies > 0 && (
            <section className="fin-notice">
              <p>
                {p.otherCurrencies} {p.otherCurrencies === 1 ? "line is" : "lines are"} in another currency and not counted here.
              </p>
            </section>
          )}
          <div className="profit-two">
            <WorkCard title="What we earned" note="Our fee from each owner statement.">
              {p.fees.length + p.cleanings.length > 0 ? <Bars lines={p.fees} more="villas" extra={p.cleanings.length > 0 ? { key: "cleanings", label: "Cleanings above the norm", note: p.cleanings.map((c) => c.label).join(", "), amountMinor: sum(p.cleanings) } : undefined} /> : <p className="empty-note">No statements for {monthName(month)} yet.</p>}
            </WorkCard>
            <div>
            <WorkCard title="What it cost us" note="Salaries come from payroll.">
              {p.salaries.length + costs.length > 0 ? <Bars lines={[...p.salaries, ...costs].sort((a, b) => (b.amountMinor > a.amountMinor ? 1 : -1))} more="costs" /> : <p className="empty-note">Our company paid nothing in {monthName(month)}.</p>}
            </WorkCard>
          <WorkCard title="Six months" note="IDR">
            <div className="fin-scroll">
              <table className="fin-table">
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    <th scope="col">Earned</th>
                    <th scope="col">Spent</th>
                    <th scope="col">Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {[...p.months].reverse().map((m) => (
                    <tr key={m.month}>
                      <th scope="row">
                        <Link href={`${PATH}?month=${m.month}`}>{monthName(m.month)}</Link>
                      </th>
                      <td>{plain(m.earnedMinor)}</td>
                      <td>{plain(m.spentMinor)}</td>
                      <td data-left={m.earnedMinor < m.spentMinor || undefined}>{plain(m.earnedMinor - m.spentMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </WorkCard>
            </div>
          </div>
        </>
      )}
      <WorkLinks
        label="More about our money"
        links={[
          { href: "/dashboard/finance/split", label: "Owners and us" },
          { href: "/dashboard/payroll", label: "Payroll" },
          { href: `/dashboard/finance/expenses?month=${month}`, label: "Expenses" },
        ]}
      />
    </div>
  );
}
