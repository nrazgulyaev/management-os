import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead, WorkLinks, type Tone } from "@/components/dashboard/work-page";
import { FinanceTable } from "@/components/finance/finance-table";
import { AddTaxButton, PayTaxButton, RemoveTaxButton, TakeTaxesButton, UndoPaymentButton } from "@/components/finance/tax-forms";
import { TaxAddButton } from "@/components/finance/tax-add-button";
import { requireOrgId } from "@/features/auth/require-org";
import { sheetProjects, sheetVillas } from "@/features/expenses/queries";
import { addMonths, monthName } from "@/features/finance/month-pure";
import { listTaxLines } from "@/features/finance/services";
import { showTotals, totalsByCurrency } from "@/features/finance/totals";
import { dueState, leftOf, paidOf, type DueState, type TaxDue } from "@/features/owner-taxes/pure";
import { listTaxDues, monthsToTake, ownersWithTerms } from "@/features/owner-taxes/queries";
import { minorToDecimal } from "@/lib/development/construction-money/cost-control-pure";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { groupBy } from "@/lib/group-by";

export const metadata = { title: "Taxes" };
export const dynamic = "force-dynamic";

const STATE: Record<DueState, { tone: Tone; words: (d: TaxDue) => string }> = {
  late: { tone: "danger", words: () => "Overdue" },
  soon: { tone: "warn", words: (d) => `Pay by ${stayDay(d.dueOn!)}` },
  open: { tone: "quiet", words: (d) => (d.dueOn ? `Pay by ${stayDay(d.dueOn)}` : "No date set") },
  paid: { tone: "ok", words: () => "Paid" },
};

function DueRow({ d, today }: { d: TaxDue; today: string }) {
  const state = STATE[dueState(d, today)];
  const paid = paidOf(d);
  const left = leftOf(d);
  return (
    <li>
      {d.dueOn ? <DateTile iso={d.dueOn} tone={state.tone === "danger" ? "danger" : undefined} /> : <span className="desk-date">No date</span>}
      <div className="who">
        <b>{d.name}</b>
        <small>{[monthName(d.month), d.villaCode, d.ownerName, d.note].filter(Boolean).join(" · ")}</small>
      </div>
      <StateDot tone={state.tone}>{state.words(d)}</StateDot>
      <div className="paid">
        <span className="bar" aria-hidden>
          <i style={{ width: `${d.amountMinor > 0n ? Number((paid * 100n) / d.amountMinor) : 0}%` }} />
        </span>
        <small>{paid === 0n ? `${formatMoneyMinor(d.amountMinor, d.currency)}, nothing paid` : `${formatMoneyMinor(paid, d.currency)} of ${formatMoneyMinor(d.amountMinor, d.currency)} paid`}</small>
      </div>
      <span className="sum">{formatMoneyMinor(left, d.currency)}</span>
      <div className="do">
        {!d.fromStatement && d.payments.length === 0 && <RemoveTaxButton id={d.id} />}
        <PayTaxButton dueId={d.id} name={d.name} left={minorToDecimal(left).replace(/\.00$/, "")} currency={d.currency} today={today} />
      </div>
    </li>
  );
}

export default async function TaxesPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const sp = await searchParams;
  const today = baliDate();
  const thisYear = Number(today.slice(0, 4));
  const year = /^20\d{2}$/.test(sp.year ?? "") ? Number(sp.year) : thisYear;
  const organizationId = await requireOrgId();
  const month = today.slice(0, 7);
  const [dues, toTake, lines, owners, villas, projects] = await Promise.all([
    listTaxDues(organizationId, `${year}-01-01`, `${year + 1}-01-01`),
    monthsToTake(organizationId, [0, -1, -2, -3].map((n) => addMonths(month, n))),
    listTaxLines(),
    ownersWithTerms(organizationId),
    sheetVillas(organizationId),
    sheetProjects(organizationId),
  ]);
  const villaOpts = villas.map((v) => ({ id: v.id, label: [v.code, v.name].filter(Boolean).join(" · ") }));
  const add = <AddTaxButton month={addMonths(month, -1)} owners={owners.map((o) => ({ id: o.id, label: o.name }))} villas={villaOpts} />;

  const ours = dues.filter((d) => d.paidBy === "company");
  const main = totalsByCurrency(ours)[0]?.currency ?? "IDR";
  const sum = (list: TaxDue[], of: (d: TaxDue) => bigint) => list.filter((d) => d.currency === main).reduce((s, d) => s + of(d), 0n);
  const short = (minor: bigint) => formatMoneyMinor(minor, main, { compact: true });
  const other = totalsByCurrency(ours.filter((d) => d.currency !== main).map((d) => ({ amountMinor: leftOf(d), currency: d.currency }))).filter((t) => t.amountMinor > 0n);
  const owed = sum(ours, (d) => d.amountMinor);
  const left = sum(ours, leftOf);
  const paid = sum(ours, paidOf);
  const late = ours.filter((d) => dueState(d, today) === "late");
  const toPay = ours.filter((d) => leftOf(d) > 0n);
  const byOwners = dues.filter((d) => d.paidBy === "owner" && leftOf(d) > 0n);
  const settled = dues.filter((d) => leftOf(d) === 0n);

  // The rate in a name differs per owner; "PPh 26 · 20%" and "PPh 26 · 10%" are one tax here.
  const names = [...groupBy(ours.filter((d) => d.currency === main), (d) => d.name.split(" · ")[0]!)]
    .map(([name, list]) => ({ name, owed: sum(list, (d) => d.amountMinor), paid: sum(list, paidOf), left: sum(list, leftOf) }))
    .sort((a, b) => (b.owed > a.owed ? 1 : -1));

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Taxes"
        lead="What has to be paid, what is paid and what is left. Set the taxes of each owner under Owner schemes; the amounts then come from the approved statements."
        actions={add}
      />
      <DbStatusNotice />
      <div className="work-tools">
        <nav className="work-seg" aria-label="Year">
          {[thisYear - 1, thisYear, ...(year > thisYear || year < thisYear - 1 ? [year] : [])].map((y) => (
            <Link key={y} href={`/dashboard/finance/taxes?year=${y}`} aria-current={y === year ? "page" : undefined}>
              {y}
            </Link>
          ))}
        </nav>
      </div>

      {toTake.map((t) => (
        <section key={t.month} className="fin-notice">
          <p>
            <b>{t.taxes === 1 ? "1 tax" : `${t.taxes} taxes`}</b> from the approved statements for {monthName(t.month)} {t.taxes === 1 ? "is" : "are"} not on this list yet.
          </p>
          <TakeTaxesButton month={t.month} />
        </section>
      ))}

      {dues.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title={`No taxes for ${year} yet`} actions={add}>
          Add a tax with its amount and the day it is due, then record each payment. You will always see how much is left.
        </WorkEmpty>
      ) : (
        <>
          {ours.length > 0 && (
            <FigureStrip
              lead={{
                label: "Left to pay",
                value: short(left).replace(/^IDR\s/, ""),
                share: owed > 0n ? 1 - Number((left * 1000n) / owed) / 1000 : 0,
                sub: `${main}${other.length ? `, and ${showTotals(other)}` : ""}`,
              }}
              rest={[
                { label: "Had to be paid", value: short(owed), sub: `for ${year} and older debts` },
                { label: "Paid", value: short(paid), sub: owed > 0n ? `${Math.round(Number((paid * 1000n) / owed) / 10)}% of it` : undefined },
                { label: "Overdue", value: short(sum(late, leftOf)), sub: late.length === 0 ? "nothing is late" : late.length === 1 ? "1 tax" : `${late.length} taxes`, tone: late.length ? "danger" : undefined },
              ]}
            />
          )}
          <WorkCard title="To pay" count={toPay.length}>
            {toPay.length === 0 ? (
              <p className="empty-note">We have no taxes left to pay.</p>
            ) : (
              <ul className="stays dues">
                {toPay.map((d) => (
                  <DueRow key={d.id} d={d} today={today} />
                ))}
              </ul>
            )}
          </WorkCard>
          {byOwners.length > 0 && (
            <WorkCard title="Owners pay themselves" count={byOwners.length} note="Not taken from their payout. Record it when the owner sends the receipt.">
              <ul className="stays dues">
                {byOwners.map((d) => (
                  <DueRow key={d.id} d={d} today={today} />
                ))}
              </ul>
            </WorkCard>
          )}
          {names.length > 1 && (
            <WorkCard title="By tax" note={`${main}, taxes we pay`}>
              <div className="fin-scroll">
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th scope="col">Tax</th>
                      <th scope="col">Had to be paid</th>
                      <th scope="col">Paid</th>
                      <th scope="col">Left</th>
                    </tr>
                  </thead>
                  <tbody>
                    {names.map((n) => (
                      <tr key={n.name}>
                        <th scope="row">{n.name}</th>
                        <td>{formatMoneyMinor(n.owed, main)}</td>
                        <td>{formatMoneyMinor(n.paid, main)}</td>
                        <td data-left={n.left > 0n || undefined}>{formatMoneyMinor(n.left, main)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </WorkCard>
          )}
          {(settled.length > 0 || dues.some((d) => d.payments.length > 0)) && (
            <WorkCard title="Payments made">
              <ul className="stays pays-made">
                {dues
                  .flatMap((d) => d.payments.map((p) => ({ ...p, d })))
                  .sort((a, b) => b.paidOn.localeCompare(a.paidOn))
                  .map((p) => (
                    <li key={p.id}>
                      <DateTile iso={p.paidOn} />
                      <div className="who">
                        <b>{p.d.name}</b>
                        <small>{[monthName(p.d.month), p.d.villaCode, p.d.ownerName, p.d.paidBy === "owner" ? "paid by the owner" : null, p.reference].filter(Boolean).join(" · ")}</small>
                      </div>
                      <span className="sum">{formatMoneyMinor(p.amountMinor, p.d.currency)}</span>
                      <span className="do">
                        <UndoPaymentButton id={p.id} />
                      </span>
                    </li>
                  ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}

      <section className="work-card">
        <details className="work-group">
          <summary>
            Taxes written into villa accounts <span>{lines.length}</span>
          </summary>
          <div className="fin-ledger">
            <p className="fin-say">A one-off tax that lowers the income of a villa in its next statement.</p>
            <TaxAddButton villas={villaOpts} projects={projects.map((p) => ({ id: p.id, label: p.name }))} />
            <FinanceTable
              voidKind="tax"
              rows={lines.map((r) => ({ id: r.id, date: r.taxDate, scope: r.villaCode ?? r.projectName ?? "All", category: r.taxType, description: r.description, amountMinor: r.amountMinor, currency: r.currency, status: r.status }))}
            />
          </div>
        </details>
      </section>
      <WorkLinks
        label="More about taxes"
        links={[
          { href: "/dashboard/finance/owner-terms", label: "Owner schemes" },
          { href: "/dashboard/finance/taxes/stay", label: "Stay taxes" },
          { href: "/dashboard/finance/split", label: "Owners and us" },
        ]}
      />
    </div>
  );
}
