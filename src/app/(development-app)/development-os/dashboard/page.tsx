import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import {
  getLatestCompanySnapshot,
  listRecentCompanySnapshots,
} from "@/lib/development/server/executive/metrics-queries";
import {
  EMPTY_SALES_PORTFOLIO,
  loadSalesPortfolio,
} from "@/lib/development/server/cabinets/sales-portfolio-queries";
import { SalesPortfolioHero } from "@/components/development/sales/sales-portfolio-hero";
import { ExecutiveOverviewTop } from "@/components/development/overview-v3/executive-overview-top";
import { KpiTile, Ring } from "@/components/dashboard/overview-charts";
import {
  AgingBars,
  HealthStack,
  MeterRow,
} from "@/components/development/executive/executive-charts";
import { windowDelta } from "@/lib/development/server/executive/dashboard-math";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { listRecentAlerts } from "@/lib/development/server/risk-radar/risk-radar-queries";
import { listDigests } from "@/lib/development/server/executive-digest/digest-queries";
import { safeQuery } from "@/lib/development/safe-query";
import {
  buildCashOnHandWidget,
  buildPayrollRunwayWidget,
  buildProjectsHealthWidget,
  buildBudgetBurnWidget,
  buildSalesPipelineWidget,
  buildInvestorCapitalWidget,
  buildQaQcWidget,
  formatMinorAsCurrency,
} from "@/lib/development/server/executive/widgets-helpers";

export const metadata: Metadata = {
  title: "Executive dashboard · Development OS",
};
export const dynamic = "force-dynamic";

const SEV_BADGE = {
  high: { box: "bg-danger text-ink-inverse", glyph: "H" },
  med: { box: "bg-warning text-ink-inverse", glyph: "M" },
  low: { box: "bg-inset text-ink-secondary", glyph: "L" },
} as const;

type AlertSeverity = "critical" | "high" | "medium" | "low" | string;

function sevTone(severity: AlertSeverity): keyof typeof SEV_BADGE {
  if (severity === "critical" || severity === "high") return "high";
  if (severity === "medium") return "med";
  return "low";
}

export default async function ExecutiveDashboardPage() {
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <ExecutiveHeader title="Executive dashboard" />
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }

  const [snapshot, history, alerts, digests, portfolio] = await Promise.all([
    safeQuery("getLatestCompanySnapshot", getLatestCompanySnapshot(), null),
    safeQuery("listRecentCompanySnapshots", listRecentCompanySnapshots(30), []),
    safeQuery(
      "listRecentAlerts",
      listRecentAlerts({
        limit: 5,
        status: ["open", "acknowledged", "investigating"],
      }),
      [],
    ),
    safeQuery("listDigests", listDigests(3), []),
    safeQuery("salesPortfolio", loadSalesPortfolio(), EMPTY_SALES_PORTFOLIO),
  ]);
  const currentMonthIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  const salesBlock = (
    <SalesPortfolioHero data={portfolio} currentMonthIso={currentMonthIso} />
  );

  if (!snapshot) {
    return (
      <DevelopmentShell>
        <ExecutiveHeader title="Executive dashboard" />
        <EmptyState
          title="No snapshots yet"
          description="Figures are collected every morning at 04:00. You can also start it from Jobs."
          action={
            <Link
              href="/dashboard/jobs"
              className="inline-flex items-center justify-center rounded-md border border-line-soft bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-muted/60"
            >
              View jobs
            </Link>
          }
        />
        {salesBlock}
      </DevelopmentShell>
    );
  }

  const baseCurrency = snapshot.baseCurrency;

  // Build widget views (data wiring preserved).
  const cash = buildCashOnHandWidget(
    {
      totalCashOnHandMinor: Number(snapshot.totalCashOnHandMinor),
      baseCurrency,
    },
    null,
  );
  const runway = buildPayrollRunwayWidget({
    weeks: Number(snapshot.payrollRunwayWeeks ?? 0),
  });
  const projHealth = buildProjectsHealthWidget({
    onTrack: snapshot.projectsOnTrack,
    atRisk: snapshot.projectsAtRisk,
    delayed: snapshot.projectsDelayed,
  });
  const budgetBurn = buildBudgetBurnWidget({
    committedMinor: snapshot.totalCommittedBudgetMinor
      ? Number(snapshot.totalCommittedBudgetMinor)
      : 0,
    actualMinor: snapshot.totalActualSpendMinor
      ? Number(snapshot.totalActualSpendMinor)
      : 0,
    baseCurrency,
  });
  const pipeline = buildSalesPipelineWidget({
    totalPipelineValueMinor: Number(snapshot.totalPipelineValueMinor),
    hotLeadsCount: snapshot.hotLeadsCount,
    baseCurrency,
  });
  const capital = buildInvestorCapitalWidget({
    committedMinor: Number(snapshot.totalCommittedCapitalMinor),
    drawnMinor: Number(snapshot.totalDrawnCapitalMinor),
    baseCurrency,
  });
  const qaqc = buildQaQcWidget({
    open: snapshot.openQaQcIssues,
    critical: snapshot.criticalQaQcIssues,
  });

  const receivables = snapshot.receivablesAging as
    | {
        current: number;
        days_1_30: number;
        days_31_60: number;
        days_61_90: number;
        days_over_90: number;
      }
    | null;

  // Oldest → newest series for sparklines / the cash chart (major units).
  const series = [...history].reverse();
  const major = (v: bigint | null | undefined) => (v == null ? 0 : Number(v) / 100);
  const cashSeries = series.map((h) => major(h.totalCashOnHandMinor));
  const pipelineSeries = series.map((h) => major(h.totalPipelineValueMinor));
  const capitalSeries = series.map((h) => major(h.totalCommittedCapitalMinor));
  const healthSeries = series.map((h) => {
    const t = h.projectsOnTrack + h.projectsAtRisk + h.projectsDelayed;
    return t > 0 ? (h.projectsOnTrack / t) * 100 : 0;
  });

  const forecast = (
    [
      ["30d", snapshot.cashAt30DaysMinor],
      ["60d", snapshot.cashAt60DaysMinor],
      ["90d", snapshot.cashAt90DaysMinor],
    ] as const
  )
    .filter(([, v]) => v != null)
    .map(([label, v]) => ({
      label,
      value: Number(v) / 100,
      text: formatMinorAsCurrency(Number(v), baseCurrency),
    }));

  const schedulePct = projHealth.healthPct;
  const total = snapshot.activeProjectsCount;
  const cashflowPositive90 =
    snapshot.cashAt90DaysMinor != null &&
    Number(snapshot.cashAt90DaysMinor) >= 0;
  const highSevRisks = alerts.filter(
    (a) => a.severity === "critical" || a.severity === "high",
  ).length;

  const periodLabel = snapshot.snapshotDate;
  const headerSub = [
    periodLabel,
    `${total} ${total === 1 ? "project" : "projects"}`,
    cashflowPositive90 ? "cashflow positive 90d" : "cash watch 90d",
    `${highSevRisks} high-severity ${highSevRisks === 1 ? "risk" : "risks"}`,
  ].join(" · ");


  return (
    <DevelopmentShell>
      <ExecutiveHeader
        title="Executive"
        emphasis="overview"
        sub={headerSub}
        actions={
          <>
            <span className="inline-flex items-center rounded-[12px] border border-line-soft bg-surface text-[13.5px] font-medium text-ink-secondary overflow-hidden">
              <span className="px-[14px] py-[9px] text-ink whitespace-nowrap">{periodLabel}</span>
              <Link
                href="/development-os/executive/quarterly"
                className="border-l border-line-soft px-[12px] py-[9px] hover:bg-muted/60"
              >
                Quarterly
              </Link>
              <Link
                href="/development-os/executive/ytd"
                className="border-l border-line-soft px-[12px] py-[9px] hover:bg-muted/60"
              >
                YTD
              </Link>
            </span>
            <Link href="/development-os/digests" className="btn btn-primary">
              Daily digest
            </Link>
          </>
        }
      />

      {/* Limestone & olive top block: cash hero, risk radar, photo KPIs. */}
      <ExecutiveOverviewTop
        cashOnHand={cash.value}
        cashDelta={windowDelta(cashSeries)?.text ?? null}
        runway={runway.value}
        cashSeries={cashSeries}
        forecast={forecast}
        cashGaps={snapshot.identifiedCashGapsCount}
        alerts={alerts.map((x) => ({
          id: x.id,
          alertCode: x.alertCode,
          title: x.title,
          severity: x.severity,
        }))}
        highSevCount={highSevRisks}
        unitsSold={portfolio.totals.unitsSold}
        unitsReserved={portfolio.totals.unitsReserved}
        unitsAvailable={portfolio.totals.unitsAvailable}
        onTrackPct={schedulePct}
        activeProjects={total}
        highRiskItems={snapshot.highRiskItemsCount}
        collectedText={
          portfolio.totals.contractedUsdMinor > 0n
            ? formatMinorAsCurrency(Number(portfolio.totals.collectedUsdMinor), "USD")
            : null
        }
        contractedText={
          portfolio.totals.contractedUsdMinor > 0n
            ? formatMinorAsCurrency(Number(portfolio.totals.contractedUsdMinor), "USD")
            : null
        }
        overdueText={
          portfolio.totals.overdueUsdMinor > 0n
            ? formatMinorAsCurrency(Number(portfolio.totals.overdueUsdMinor), "USD")
            : null
        }
      />

      {/* KPI tiles with 30-day sparklines. */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Sales pipeline"
          value={pipeline.value}
          sub={`${pipeline.hotLeadsCount} hot leads`}
          delta={windowDelta(pipelineSeries)}
          spark={pipelineSeries}
          sparkLabel="Sales pipeline, last 30 days"
        />
        <KpiTile
          label="Investor capital committed"
          value={capital.value}
          sub={`${capital.drawnPct.toFixed(0)}% drawn`}
          delta={windowDelta(capitalSeries)}
          spark={capitalSeries}
          sparkLabel="Committed capital, last 30 days"
        />
        <KpiTile
          label="Projects on schedule"
          value={total > 0 ? `${schedulePct.toFixed(0)}%` : "—"}
          sub={`${snapshot.highRiskItemsCount} high-risk items`}
          spark={healthSeries}
          sparkLabel="Share of projects on track, last 30 days"
        />
        <KpiTile
          label="QA/QC issues open"
          value={qaqc.value}
          sub={`${qaqc.critical} critical · ${snapshot.pendingChangeOrders} change orders`}
        />
      </div>

      {/* Portfolio health. */}
      <div className="grid grid-cols-1 gap-3.5">
        <div className="card p-5 flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-medium m-0">Portfolio health</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">
                {total} active {total === 1 ? "project" : "projects"}
              </div>
            </div>
            <Link href="/development-os/projects" className="text-[13px] text-accent hover:underline">
              Projects
            </Link>
          </div>
          <div className="flex items-center gap-5">
            <Ring
              id="exec-sched"
              pct={schedulePct}
              size={120}
              stroke={13}
              ariaLabel={`${schedulePct.toFixed(0)}% of projects on track`}
            >
              <span className="text-[24px] font-medium leading-none">
                {total > 0 ? `${schedulePct.toFixed(0)}%` : "—"}
              </span>
              <span className="text-[11px] text-ink-tertiary mt-1">on track</span>
            </Ring>
            <div className="flex-1 min-w-0">
              <HealthStack
                onTrack={projHealth.breakdown.onTrack}
                atRisk={projHealth.breakdown.atRisk}
                delayed={projHealth.breakdown.delayed}
              />
            </div>
          </div>
          <MeterRow
            label="Budget burn"
            value={budgetBurn.value}
            pct={budgetBurn.burnPct}
            sub={`${formatMinorAsCurrency(budgetBurn.remainingMinor, baseCurrency)} of committed budget left`}
          />
          <MeterRow
            label="Investor capital drawn"
            value={`${capital.drawnPct.toFixed(0)}%`}
            pct={capital.drawnPct}
            sub={`${formatMinorAsCurrency(capital.availableMinor, baseCurrency)} still available`}
          />
          <div className="text-[12px] text-ink-tertiary">
            {snapshot.identifiedCashGapsCount} cash gaps identified
          </div>
        </div>
      </div>

      {/* Sales: contracted value, inventory map, collections. */}
      {salesBlock}

      {/* Receivables aging · risk radar · digests. */}
      <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-[1fr_1fr]">
        <div className="card p-5">
          <h2 className="text-[16px] font-medium m-0">Receivables aging</h2>
          <div className="text-[12px] text-ink-tertiary mt-0.5 mb-4">
            Outstanding by days past due
          </div>
          {receivables ? (
            <AgingBars
              aging={receivables}
              format={(m) => formatMinorAsCurrency(m, baseCurrency)}
            />
          ) : (
            <p className="text-[13px] text-ink-tertiary m-0">No receivables data in this snapshot.</p>
          )}
        </div>

        <div className="card p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-[16px] font-medium m-0">
              Risk radar <span className="text-ink-tertiary">· {alerts.length}</span>
            </h2>
            <Link href="/development-os/risk-radar" className="text-[13px] text-accent hover:underline">
              All alerts
            </Link>
          </div>
          <div className="mt-2">
            {alerts.length === 0 ? (
              <p className="py-3 text-sm text-ink-tertiary">No open alerts.</p>
            ) : (
              alerts.map((a) => {
                const tone = sevTone(a.severity);
                const badge = SEV_BADGE[tone];
                return (
                  <Link
                    key={a.id}
                    href={`/development-os/risk-radar/${a.alertCode}`}
                    className="grid grid-cols-[30px_1fr_auto] items-center gap-3 border-b border-line-soft py-2.5 last:border-b-0 hover:opacity-80"
                  >
                    <span
                      className={`inline-flex h-[30px] w-[30px] items-center justify-center rounded-[9px] text-[12px] font-medium ${badge.box}`}
                    >
                      {badge.glyph}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-ink">{a.title}</span>
                      <span className="mt-px block truncate text-[11.5px] text-ink-tertiary">
                        {a.alertCategory.replace(/_/g, " ")}
                      </span>
                    </span>
                    <span className="rounded-full bg-inset px-2 py-0.5 text-[11px] capitalize text-ink-tertiary">
                      {humanize(a.severity)}
                    </span>
                  </Link>
                );
              })
            )}
          </div>

          <h2 className="text-[16px] font-medium mt-6 mb-2">
            Digests <span className="text-ink-tertiary">· {digests.length}</span>
          </h2>
          {digests.length === 0 ? (
            <p className="text-[13px] text-ink-tertiary m-0">
              No digest yet. The next one comes out on the 1st.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {digests.map((d) => (
                <Link
                  key={d.id}
                  href="/development-os/digests"
                  className="block rounded-[12px] bg-inset px-3.5 py-[11px] text-[12.5px] leading-relaxed text-ink-secondary hover:opacity-85"
                >
                  <span className="mb-1 block text-[11.5px] text-ink-tertiary">
                    {d.periodLabel} · {formatDistanceToNowStrict(new Date(d.periodEnd))} ago
                  </span>
                  <span className="line-clamp-2">{d.executiveSummary}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </DevelopmentShell>
  );
}

function ExecutiveHeader({
  title,
  emphasis,
  sub,
  actions,
}: {
  title: string;
  emphasis?: string;
  sub?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="min-w-0">
        {sub ? (
          <p className="m-0 text-[13px]" style={{ color: "var(--t-ink-3)" }}>
            {sub}
          </p>
        ) : null}
        <h1 className="tx-serif m-0 mt-0.5 text-[clamp(30px,4vw,40px)] leading-[1.05] text-ink">
          {title}
          {emphasis ? <em> {emphasis}</em> : null}
        </h1>
      </div>
      {actions ? (
        <div className="ml-auto flex max-w-full flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
