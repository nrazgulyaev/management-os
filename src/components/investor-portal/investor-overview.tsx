/**
 * Investor-portal overview (2026-12 redesign, "clean dashboards").
 * Presentational only: the page loads the data (scoped to the signed-in
 * investor) and passes it in.
 */
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PortalBadge } from "@/components/investor-portal/portal-primitives";
import { Ring } from "@/components/dashboard/overview-charts";
import type { InvestorProjectCosts } from "@/features/investor-portal/investor-costs";
import {
  capitalSplit,
  costBar,
  usdShort as fmtUsd,
} from "@/features/investor-portal/investor-home-math";
import { trendPaths } from "@/lib/development/server/cabinets/sales-portfolio-math";
import type {
  CapitalLedgerEvent,
  DistributionRecord,
  InvestorConstructionRow,
  InvestorDashboardKpis,
  InvestorProjectInterest,
  NavSeriesPoint,
} from "@/features/investor-portal/investor-portal-queries";

const EVENT_TONE: Record<string, "success" | "info" | "gold"> = {
  commitment: "info",
  drawdown: "gold",
  distribution: "success",
};

export interface InvestorOverviewData {
  investorName: string;
  kpis: InvestorDashboardKpis | null;
  ledger: CapitalLedgerEvent[];
  interest: InvestorProjectInterest[];
  nav: NavSeriesPoint[];
  dists: DistributionRecord[];
  construction: InvestorConstructionRow[];
  costs: InvestorProjectCosts[];
}

export function InvestorOverview({
  investorName,
  kpis,
  ledger,
  interest,
  nav,
  dists,
  construction,
  costs,
}: InvestorOverviewData) {
  const ytdDist = dists.reduce((s, d) => s + d.shareUsdMinor, 0n);
  const navLast = nav[nav.length - 1]?.totalNavUsdMinor ?? 0n;
  const navPrev = nav.length >= 2 ? nav[nav.length - 2].totalNavUsdMinor : navLast;
  const navGrowthPct =
    Number(navPrev) > 0 ? ((Number(navLast) - Number(navPrev)) / Number(navPrev)) * 100 : 0;
  const insight =
    nav.length >= 2 && Number(navLast) > Number(navPrev)
      ? `Latest quarter NAV grew ${navGrowthPct.toFixed(1)}% across your portfolio.`
      : nav.length >= 2
        ? `Latest quarter NAV was flat-to-down across your portfolio.`
        : `Your portfolio is established. NAV snapshots begin populating next quarter.`;

  const committed = kpis?.totalCommittedUsdMinor ?? 0n;
  const drawn = kpis?.totalDrawnUsdMinor ?? 0n;
  const split = capitalSplit(committed, drawn);
  const navExposure = kpis?.currentNavExposureUsdMinor ?? 0n;

  // NAV chart geometry (dark hero).
  const W = 640;
  const H = 150;
  const navValues = nav.map((p) => Number(p.totalNavUsdMinor) / 100);
  const navGeo = trendPaths(navValues, W, H, 14);
  const navDot = navGeo.points[navGeo.points.length - 1];

  return (
    <div className="flex flex-col gap-3.5">
      {/* Greeting */}
      <header className="flex flex-wrap items-end justify-between gap-4 mb-3">
        <div className="min-w-0">
          <div className="text-[12.5px] text-ink-tertiary">
            {kpis?.projectsCount ?? 0} {kpis?.projectsCount === 1 ? "project" : "projects"} ·{" "}
            {kpis ? `${kpis.averageProfitSharePct.toFixed(1)}%` : "—"} avg profit share
          </div>
          <h1 className="text-[34px] leading-tight font-medium tracking-[-0.03em] mt-1 mb-0">
            Welcome back, {investorName.split(" ")[0]}. <em>Here is your capital.</em>
          </h1>
          <p className="text-[14px] text-ink-secondary mt-2 mb-0">{insight}</p>
        </div>
        <Link href="/investor-portal/q4-brief" className="btn btn-secondary inline-flex items-center gap-1.5">
          Read the Q-brief
          <ArrowUpRight className="w-4 h-4" strokeWidth={1.75} />
        </Link>
      </header>

      {/* Hero: NAV (dark) · capital ring */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.55fr_1fr]">
        <div
          className="relative overflow-hidden rounded-[var(--r-card-lg,20px)] p-6 text-white"
          style={{ background: "var(--gradient-ink-deep)" }}
        >
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{ width: 320, height: 320, left: -90, bottom: -170, background: "var(--accent)", filter: "blur(80px)", opacity: 0.5 }}
          />
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{ width: 220, height: 220, right: -50, top: -100, background: "var(--gold)", filter: "blur(70px)", opacity: 0.45 }}
          />
          <div className="relative flex flex-wrap items-start justify-between gap-5">
            <div>
              <div className="text-[12px] opacity-65">Your NAV share</div>
              <div className="flex items-center gap-3 mt-2">
                <span className="text-[42px] font-medium tracking-[-0.04em] leading-none">
                  {navExposure > 0n ? fmtUsd(navExposure) : "—"}
                </span>
                {nav.length >= 2 ? (
                  <span
                    className="text-[11.5px] font-medium rounded-full px-2 py-0.5"
                    style={{
                      background: "rgba(255,255,255,0.12)",
                      color: navGrowthPct > 0 ? "#8CE99A" : navGrowthPct < 0 ? "#FFA8A8" : "#fff",
                    }}
                  >
                    {navGrowthPct > 0 ? "+" : ""}
                    {navGrowthPct.toFixed(1)}% QoQ
                  </span>
                ) : null}
              </div>
              <div className="text-[12px] opacity-65 mt-2">Latest quarter valuation of your stake</div>
            </div>
            <dl className="flex gap-6 text-[12px] m-0">
              <div>
                <dt className="opacity-65">Distributed</dt>
                <dd className="text-[20px] font-medium m-0 mt-1">
                  {kpis && kpis.totalDistributedUsdMinor > 0n ? fmtUsd(kpis.totalDistributedUsdMinor) : "—"}
                </dd>
              </div>
              <div>
                <dt className="opacity-65">This year</dt>
                <dd className="text-[20px] font-medium m-0 mt-1">{ytdDist > 0n ? fmtUsd(ytdDist) : "—"}</dd>
              </div>
            </dl>
          </div>
          <div className="relative mt-6">
            {nav.length >= 2 ? (
              <>
                <svg
                  role="img"
                  aria-label={`NAV by quarter: ${nav.map((p) => `${p.quarterLabel} ${fmtUsd(p.totalNavUsdMinor)}`).join(", ")}`}
                  viewBox={`0 0 ${W} ${H}`}
                  preserveAspectRatio="none"
                  style={{ width: "100%", height: H, display: "block", overflow: "visible" }}
                >
                  <defs>
                    <linearGradient id="inv-nav-f" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#748FFC" stopOpacity="0.38" />
                      <stop offset="1" stopColor="#748FFC" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="inv-nav-s" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0" stopColor="#748FFC" />
                      <stop offset="1" stopColor="#B197FC" />
                    </linearGradient>
                  </defs>
                  {[1, 2, 3].map((k) => (
                    <line key={k} x1={0} x2={W} y1={(H * k) / 4} y2={(H * k) / 4} stroke="rgba(255,255,255,0.10)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
                  ))}
                  <path d={navGeo.area} fill="url(#inv-nav-f)" />
                  <path d={navGeo.line} fill="none" stroke="url(#inv-nav-s)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
                {navDot ? (
                  <span
                    aria-hidden="true"
                    className="absolute rounded-full"
                    style={{ right: -5, top: navDot.y - 5, width: 10, height: 10, background: "#B197FC", boxShadow: "0 0 0 6px rgba(177,151,252,0.25)" }}
                  />
                ) : null}
                <div className="flex justify-between text-[11px] opacity-50 mt-2">
                  {nav.map((p) => (
                    <span key={p.quarterEndDate}>{p.quarterLabel}</span>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-[13px] opacity-65 m-0">
                The NAV trend appears after two quarterly valuations.
              </p>
            )}
          </div>
        </div>

        <div className="card p-5 flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-medium m-0">Your capital</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">Committed vs drawn</div>
            </div>
            <Link href="/investor-portal/capital" className="text-[13px] text-accent hover:underline">
              Ledger →
            </Link>
          </div>
          <div className="flex items-center gap-5">
            <Ring
              id="inv-capital"
              pct={split.drawnPct}
              size={124}
              stroke={13}
              ariaLabel={`${split.drawnPct.toFixed(0)}% of committed capital drawn`}
            >
              <span className="text-[24px] font-medium leading-none">{split.drawnPct.toFixed(0)}%</span>
              <span className="text-[11px] text-ink-tertiary mt-1">drawn</span>
            </Ring>
            <dl className="flex-1 min-w-0 flex flex-col gap-3 m-0 text-[13px]">
              <Stat dot="var(--inset)" label="Committed" value={committed > 0n ? fmtUsd(committed) : "—"} />
              <Stat dot="var(--accent)" label="Drawn" value={drawn > 0n ? fmtUsd(drawn) : "—"} />
              <Stat dot="var(--gold)" label="Still to call" value={split.undrawn > 0n ? fmtUsd(split.undrawn) : "—"} />
            </dl>
          </div>
          <Link
            href="/investor-portal/distributions"
            className="rounded-[14px] bg-inset px-4 py-3 flex items-center justify-between gap-3 hover:opacity-85"
          >
            <span>
              <span className="block text-[12px] text-ink-tertiary">Distributions</span>
              <span className="block text-[13.5px] font-medium mt-0.5">
                {dists.length} {dists.length === 1 ? "payment" : "payments"} received
              </span>
            </span>
            <span className="text-[13px] text-accent">View →</span>
          </Link>
        </div>
      </div>

      {/* Projects: interest + where the money goes */}
      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[16px] font-medium m-0">Your projects</h2>
            <div className="text-[12px] text-ink-tertiary mt-0.5">
              Your stake and every cost booked to the project, against its budget
            </div>
          </div>
          <Link href="/investor-portal/costs" className="text-[13px] text-accent hover:underline">
            All costs →
          </Link>
        </div>
        {interest.length === 0 ? (
          <p className="text-[13px] text-ink-tertiary m-0">No project commitments yet.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {interest.map((p) => {
              const c = costs.find((x) => x.projectId === p.projectId);
              const bar = c ? costBar(c.totals) : null;
              const own = Math.max(0, Math.min(100, p.ownershipPct));
              return (
                <div key={p.projectId} className="rounded-[16px] border border-line-soft p-5 flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[18px] font-medium leading-tight m-0 truncate">{p.projectName}</h3>
                      <div className="text-[12px] text-ink-tertiary mt-1">
                        {p.profitSharePct}% profit share
                      </div>
                    </div>
                    <PortalBadge tone="outline">{p.fundClass}</PortalBadge>
                  </div>

                  <div>
                    <div className="flex justify-between text-[12px] text-ink-tertiary">
                      <span>Your ownership</span>
                      <span className="text-ink font-medium">{p.ownershipPct.toFixed(1)}%</span>
                    </div>
                    <div
                      role="img"
                      aria-label={`You own ${p.ownershipPct.toFixed(1)}% of ${p.projectName}`}
                      className="flex h-2.5 rounded-full overflow-hidden gap-[3px] mt-2"
                    >
                      <div style={{ flex: Math.max(own, 0.5), background: "linear-gradient(90deg, var(--accent), var(--gold))" }} />
                      <div style={{ flex: Math.max(100 - own, 0.5), background: "var(--inset)" }} />
                    </div>
                  </div>

                  {bar && c ? (
                    <div>
                      <div className="flex justify-between text-[12px] text-ink-tertiary">
                        <span>Construction spend vs budget</span>
                        <span className={bar.overBudget ? "text-danger font-medium" : "text-ink font-medium"}>
                          {c.totals.budgeted > 0n ? `${bar.usedPct}% used` : "no budget set"}
                        </span>
                      </div>
                      <div
                        role="img"
                        aria-label={`${p.projectName}: spent ${fmtUsd(c.totals.actual)}, open orders ${fmtUsd(c.totals.committed)}, budget ${fmtUsd(c.totals.budgeted)}`}
                        className="flex h-2.5 rounded-full overflow-hidden bg-inset mt-2"
                      >
                        <div style={{ width: `${bar.actualPct}%`, background: bar.overBudget ? "var(--danger)" : "var(--ink)" }} />
                        <div style={{ width: `${bar.committedPct}%`, background: "var(--gold)" }} />
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-tertiary mt-2">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden="true" className="w-2 h-2 rounded-[3px]" style={{ background: bar.overBudget ? "var(--danger)" : "var(--ink)" }} />
                          Spent {fmtUsd(c.totals.actual)}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden="true" className="w-2 h-2 rounded-[3px]" style={{ background: "var(--gold)" }} />
                          Ordered {fmtUsd(c.totals.committed)}
                        </span>
                        <span>Budget {c.totals.budgeted > 0n ? fmtUsd(c.totals.budgeted) : "—"}</span>
                      </div>
                    </div>
                  ) : null}

                  <div className="grid grid-cols-3 gap-3 pt-3 border-t border-line-soft">
                    <Cell label="Committed" value={fmtUsd(p.committedUsdMinor)} />
                    <Cell label="Drawn" value={fmtUsd(p.drawnUsdMinor)} />
                    <Cell
                      label="NAV share"
                      value={p.currentNavShareUsdMinor > 0n ? fmtUsd(p.currentNavShareUsdMinor) : "—"}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Activity · construction */}
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.3fr_1fr]">
        <section className="card p-5">
          <div className="flex items-start justify-between gap-3 mb-2">
            <div>
              <h2 className="text-[16px] font-medium m-0">Recent activity</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">Commitments, capital calls and payouts</div>
            </div>
            <Link href="/investor-portal/capital" className="text-[13px] text-accent hover:underline">
              Full ledger →
            </Link>
          </div>
          {ledger.length === 0 ? (
            <p className="text-[13px] text-ink-tertiary m-0">No capital events recorded yet.</p>
          ) : (
            <ul className="divide-y divide-line-soft m-0 p-0 list-none">
              {ledger.map((e) => (
                <li key={`${e.eventType}-${e.id}`} className="py-3 flex items-center gap-3.5">
                  <PortalBadge tone={EVENT_TONE[e.eventType]}>{e.eventType}</PortalBadge>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13.5px] truncate">{e.narrative}</div>
                    <div className="text-[11.5px] text-ink-tertiary">
                      {e.projectName ?? "—"} · {e.date}
                    </div>
                  </div>
                  <div
                    className="text-[13.5px] font-medium whitespace-nowrap"
                    style={{ color: e.eventType === "distribution" ? "var(--success)" : "var(--ink)" }}
                  >
                    {e.eventType === "distribution" ? "+" : ""}
                    {fmtUsd(e.amountUsdMinor)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div>
              <h2 className="text-[16px] font-medium m-0">On site</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">Construction activity on your projects</div>
            </div>
            <Link href="/investor-portal/construction" className="text-[13px] text-accent hover:underline">
              Full view →
            </Link>
          </div>
          {construction.length === 0 ? (
            <p className="text-[13px] text-ink-tertiary m-0">No construction activity yet.</p>
          ) : (
            <div className="flex flex-col gap-2.5">
              {construction.map((c) => (
                <div key={c.projectId} className="rounded-[14px] bg-inset px-4 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[13.5px] font-medium truncate">{c.projectName}</span>
                    <span className="text-[11.5px] text-ink-tertiary whitespace-nowrap">
                      {c.latestReportDate ? `Last report ${c.latestReportDate}` : "No reports yet"}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-2.5">
                    <Cell label="Work packages" value={String(c.workPackagesCount)} />
                    <Cell label="Site reports" value={String(c.siteReportsCount)} />
                    <Cell label="QA issues" value={String(c.qaInspectionsCount)} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ dot, label, value }: { dot: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="inline-flex items-center gap-2 text-ink-tertiary">
        <span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: dot }} />
        {label}
      </dt>
      <dd className="m-0 font-medium">{value}</dd>
    </div>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-ink-tertiary">{label}</div>
      <div className="text-[14px] font-medium text-ink mt-0.5">{value}</div>
    </div>
  );
}
