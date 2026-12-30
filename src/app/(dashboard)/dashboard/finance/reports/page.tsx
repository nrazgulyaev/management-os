import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { movePeriod, periodAt, readPeriod } from "@/features/finance-reports/period-pure";
import { REPORTS, type ReportKey } from "@/features/finance-reports/reports";
import { addMonths } from "@/features/finance/month-pure";
import { showTotals } from "@/features/finance/totals";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Financial reports" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/finance/reports";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ period?: string; month?: string; year?: string }> }) {
  const sp = await searchParams;
  const last = addMonths(baliDate().slice(0, 7), -1);
  const p = readPeriod(sp.period ?? sp.month ?? sp.year, last);
  const organizationId = await requireOrgId();
  const keys = Object.keys(REPORTS) as ReportKey[];
  const built = await Promise.all(keys.map((k) => REPORTS[k].build(organizationId, p)));
  const anchor = p.last > last && p.from.slice(0, 7) <= last ? last : p.last;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance", label: "Finance" }} title="Financial reports" lead="Every report for a month, a quarter or a year. Open it here or download it for your accountant." />
      <DbStatusNotice />
      <div className="work-tools">
        <nav className="work-step fin-step" aria-label="Period">
          <Link href={`${PATH}?period=${movePeriod(p, -1).key}`} aria-label="Earlier">
            <ChevronLeft width={18} height={18} aria-hidden />
          </Link>
          <Link href={PATH} title="Go to the last month">
            {p.name}
          </Link>
          <Link href={`${PATH}?period=${movePeriod(p, 1).key}`} aria-label="Later">
            <ChevronRight width={18} height={18} aria-hidden />
          </Link>
        </nav>
        <nav className="work-seg" aria-label="Length of the period">
          {(["month", "quarter", "year"] as const).map((kind) => (
            <Link key={kind} href={`${PATH}?period=${periodAt(kind, anchor).key}`} aria-current={kind === p.kind ? "page" : undefined}>
              {kind === "month" ? "Month" : kind === "quarter" ? "Quarter" : "Year"}
            </Link>
          ))}
        </nav>
      </div>

      <section className="fin-pack">
        <div>
          <h2>Everything for {p.name}</h2>
          <p>One Excel file with a sheet for each report below. Amounts are numbers, so they can be added up and filtered.</p>
        </div>
        <a href={`${PATH}/all?period=${p.key}`} className="btn btn-primary" download>
          Download Excel
        </a>
      </section>

      <WorkCard title="One by one">
        <ul className="fin-reports">
          {keys.map((k, i) => {
            const { title, about, figure, href } = REPORTS[k];
            const { rows, totals } = built[i]!;
            return (
              <li key={k}>
                <div>
                  <Link href={href}>{title}</Link>
                  <small>{about}</small>
                </div>
                <span>
                  {figure === null || rows.length === 0 ? null : <b>{showTotals(totals)}</b>}
                  <small>{rows.length === 0 ? "nothing in this period" : [figure, rows.length === 1 ? "1 row" : `${rows.length} rows`].filter(Boolean).join(", ")}</small>
                </span>
                {rows.length > 0 && (
                  <a href={`${PATH}/${k}?period=${p.key}`} className="btn btn-ghost" download aria-label={`Download ${title} as CSV`}>
                    CSV
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </WorkCard>
      <WorkLinks
        label="Other reports"
        links={[
          { href: "/dashboard/finance/management-pnl", label: "Our own profit and loss" },
          { href: "/dashboard/finance/statements/annual", label: "Year summary for an owner (PDF)" },
          { href: "/dashboard/finance/payout-matching", label: "Platform payouts" },
          { href: "/dashboard/finance/reserves", label: "Reserves" },
          { href: "/dashboard/finance/taxes/stay", label: "Stay taxes" },
        ]}
      />
    </div>
  );
}
