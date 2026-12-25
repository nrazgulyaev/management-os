/**
 * Investor-portal overview. Presentational only: the page loads the data
 * (scoped to the signed-in investor) and passes it in.
 */
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Ring } from "@/components/dashboard/overview-charts";
import type { InvestorProjectCosts } from "@/features/investor-portal/investor-costs";
import { capitalSplit, lastChangePct, splitPayouts, usdShort } from "@/features/investor-portal/investor-home-math";
import { HomeHero } from "@/components/investor-portal/home-v3/hero";
import { CostsTable } from "@/components/investor-portal/home-v3/costs-table";
import { ActivityCard, ComingUp, NavCard, ProjectCards, QuarterCard } from "@/components/investor-portal/home-v3/sections";
import type {
  CapitalLedgerEvent,
  DistributionRecord,
  InvestorConstructionRow,
  InvestorDashboardKpis,
  InvestorProjectInterest,
  NavSeriesPoint,
  QuarterNarrative,
  UpcomingCall,
} from "@/features/investor-portal/investor-portal-queries";

export interface InvestorOverviewData {
  investorName: string;
  kpis: InvestorDashboardKpis | null;
  ledger: CapitalLedgerEvent[];
  interest: InvestorProjectInterest[];
  nav: NavSeriesPoint[];
  dists: DistributionRecord[];
  construction: InvestorConstructionRow[];
  costs: InvestorProjectCosts[];
  calls: UpcomingCall[];
  narrative: QuarterNarrative | null;
  /** Current year in the app's time zone. */
  year: number;
}

export function InvestorOverview({
  investorName, kpis, ledger, interest, nav, dists, construction, costs, calls, narrative, year,
}: InvestorOverviewData) {
  const change = lastChangePct(nav.map((p) => p.totalNavUsdMinor));
  const insight =
    change === null
      ? "The first quarterly valuations are still ahead."
      : `Your share is worth ${Math.abs(change).toFixed(1)}% ${change >= 0 ? "more" : "less"} than a quarter ago.`;
  const committed = kpis?.totalCommittedUsdMinor ?? 0n;
  const drawn = kpis?.totalDrawnUsdMinor ?? 0n;
  const split = capitalSplit(committed, drawn);
  const { upcoming, receivedThisYear } = splitPayouts(dists, year);

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <HomeHero
        investorName={investorName}
        projectsCount={kpis?.projectsCount ?? 0}
        projectLabel={interest.length === 1 ? interest[0].projectName : null}
        committed={committed}
        drawn={drawn}
        navExposure={kpis?.currentNavExposureUsdMinor ?? 0n}
        distributed={kpis?.totalDistributedUsdMinor ?? 0n}
        avgProfitSharePct={kpis && kpis.projectsCount > 0 ? kpis.averageProfitSharePct : null}
        insight={insight}
      />

      <div className="bento">
        <div className="b8">
          <NavCard nav={nav} navShare={kpis?.currentNavExposureUsdMinor ?? 0n} changePct={change} href="/investor-portal/nav" />
        </div>
        <div className="b4">
          <section className="assist-card next-card capital-card">
            <h2>Your <em>capital</em></h2>
            <Ring id="inv-capital" pct={split.drawnPct} size={150} stroke={14} ariaLabel={`${split.drawnPct.toFixed(0)}% of committed capital paid in`}>
              <span className="n">{split.drawnPct.toFixed(0)}%</span>
              <span className="t">paid in</span>
            </Ring>
            <dl>
              <div><dt>Committed</dt><dd>{usdShort(committed)}</dd></div>
              <div><dt>Still to pay in</dt><dd>{usdShort(split.undrawn)}</dd></div>
              <div><dt>Received in {year}</dt><dd>{usdShort(receivedThisYear)}</dd></div>
            </dl>
            <div className="foot">
              <Link href="/investor-portal/dashboard">Your position<ArrowUpRight width={16} height={16} aria-hidden /></Link>
            </div>
          </section>
        </div>
        <div className="b6"><ComingUp calls={calls} payouts={upcoming} /></div>
        <div className="b6">
          <QuarterCard
            narrative={narrative}
            quarterLabel={nav[nav.length - 1]?.quarterLabel ?? null}
            photo={construction.find((c) => c.projectName === narrative?.notes[0]?.projectName)?.photoUrl ?? null}
            fallback={insight}
          />
        </div>
      </div>

      <ProjectCards interest={interest} construction={construction} costs={costs} />
      {costs.some((c) => c.categories.length > 0) && <CostsTable costs={costs} />}
      <ActivityCard ledger={ledger} />
    </div>
  );
}
