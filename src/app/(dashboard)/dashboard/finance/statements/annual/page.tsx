import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { RevenueLine } from "@/components/dashboard/overview-v3/overview-top";
import { PickLink } from "@/components/finance/pick-link";
import { requireOrgId } from "@/features/auth/require-org";
import { MONTH_NAMES, type AnnualBlock, type AnnualCurrencySummary, type MonthTotals } from "@/features/finance/annual-summary-pure";
import { getOwnerAnnualSummary, listOwnersWithStatementsInYear } from "@/features/finance/annual-summary-queries";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "The owner's year" };
export const dynamic = "force-dynamic";

const COLS: { label: string; get: (m: MonthTotals) => bigint; always?: boolean }[] = [
  { label: "Income", get: (m) => m.grossRevenueMinor, always: true },
  { label: "Fees", get: (m) => m.feesMinor, always: true },
  { label: "Costs", get: (m) => m.expensesMinor, always: true },
  { label: "Taxes", get: (m) => m.taxesMinor },
  { label: "Reserve", get: (m) => m.reservesMinor },
  { label: "Other", get: (m) => m.otherDeductionsMinor },
  { label: "For the owner", get: (m) => m.netToOwnerMinor, always: true },
  { label: "Paid out", get: (m) => m.payoutsPaidMinor, always: true },
];

function Months({ block, currency }: { block: AnnualBlock; currency: string }) {
  const bare = (v: bigint) => formatMoneyMinor(v, currency).replace(/^IDR\s/, "");
  const cols = COLS.filter((c) => c.always || c.get(block.totals) !== 0n);
  return (
    <div className="fin-scroll">
      <table className="fin-table year-table">
        <thead>
          <tr>
            <th scope="col">Month</th>
            {cols.map((c) => (
              <th key={c.label} scope="col">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.months.filter((m) => m.statementCount > 0).map((m) => (
            <tr key={m.month}>
              <th scope="row">
                {MONTH_NAMES[m.month - 1]}
                {m.disputedCount > 0 && <small>The owner does not agree</small>}
              </th>
              {cols.map((c) => (
                <td key={c.label}>{bare(c.get(m))}</td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">The year</th>
            {cols.map((c) => (
              <td key={c.label}>{bare(c.get(block.totals))}</td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Year({ c, year }: { c: AnnualCurrencySummary; year: number }) {
  const short = (v: bigint) => formatMoneyMinor(v, c.currency, { compact: true }).replace(/^IDR\s/, "");
  const left = c.totals.netToOwnerMinor - c.totals.payoutsPaidMinor;
  const seen = c.months.filter((m) => m.statementCount > 0);
  return (
    <>
      <FigureStrip
        lead={{
          label: `For the owner in ${year}, ${c.currency}`,
          value: short(c.totals.netToOwnerMinor),
          share: c.totals.netToOwnerMinor > 0n ? Number(c.totals.payoutsPaidMinor) / Number(c.totals.netToOwnerMinor) : undefined,
          sub: left > 0n ? `${short(c.totals.payoutsPaidMinor)} paid out, ${short(left)} not yet` : "All of it is paid out",
        }}
      >
        <RevenueLine
          data={seen.map((m) => ({ label: MONTH_NAMES[m.month - 1]!.slice(0, 3), value: Math.max(0, Number(m.netToOwnerMinor)), display: short(m.netToOwnerMinor) }))}
          pad={false}
          ariaLabel={`What the owner earned by month in ${year}`}
        />
      </FigureStrip>
      <WorkCard title="Month by month">
        <Months block={c} currency={c.currency} />
      </WorkCard>
      {c.villas.length > 1 &&
        c.villas.map((v) => (
          <details key={v.villaId ?? "none"} className="work-group">
            <summary>
              {v.villaLabel} <span>{short(v.totals.netToOwnerMinor)}</span>
            </summary>
            <Months block={v} currency={c.currency} />
          </details>
        ))}
    </>
  );
}

export default async function AnnualOwnerSummaryPage({ searchParams }: { searchParams: Promise<{ year?: string; owner?: string }> }) {
  const sp = await searchParams;
  const orgId = await requireOrgId();
  const thisYear = Number(baliDate().slice(0, 4));
  const y = Number(sp.year);
  const year = Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : thisYear - 1;
  const owners = await listOwnersWithStatementsInYear(orgId, year);
  const ownerId = owners.some((o) => o.ownerId === sp.owner) ? sp.owner! : owners[0]?.ownerId;
  const data = ownerId ? await getOwnerAnnualSummary(orgId, ownerId, year) : null;
  const href = (yr: number, owner = sp.owner) => `/dashboard/finance/statements/annual?year=${yr}${owner ? `&owner=${owner}` : ""}`;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance/statements", label: "Owner statements" }}
        title="The owner's year"
        lead="Approved and paid statements of one owner added up. It is not a tax return."
        actions={
          data && (
            <a className="btn btn-primary" href={`/api/finance/annual-summary?ownerId=${data.ownerId}&year=${year}`}>
              Download PDF
            </a>
          )
        }
      />
      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Year">
          <Link href={href(year - 1)} aria-label="Previous year">
            <ChevronLeft width={18} height={18} aria-hidden />
          </Link>
          <span>{year}</span>
          {year < thisYear ? (
            <Link href={href(year + 1)} aria-label="Next year">
              <ChevronRight width={18} height={18} aria-hidden />
            </Link>
          ) : (
            <span aria-hidden />
          )}
        </nav>
        {owners.length > 1 && <PickLink label="Owner" value={ownerId!} options={owners.map((o) => ({ value: o.ownerId, label: o.ownerName, href: href(year, o.ownerId) }))} />}
      </div>
      {data && data.summary.currencies.length > 0 ? (
        <>
          <h2 className="year-of">{data.ownerName}</h2>
          {data.summary.currencies.map((c) => (
            <Year key={c.currency} c={c} year={year} />
          ))}
        </>
      ) : (
        <WorkEmpty photo="villa-courtyard" title={`No approved statements in ${year}`}>
          Once statements of {year} are approved, the year of each owner is added up here.
        </WorkEmpty>
      )}
    </div>
  );
}
