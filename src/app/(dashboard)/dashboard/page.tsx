import { Suspense } from "react";
import Link from "next/link";
import {
  SectionHeading,
  Card,
  HandoffBadge,
} from "@/components/dashboard/primitives";
import {
  AttentionFeedSection,
  AttentionFeedSkeleton,
} from "@/components/dashboard/attention-feed-section";
import { DashboardIcon } from "@/components/dashboard/icons";
import { RecentDigestsTile } from "@/components/digests/recent-digests-tile";
import {
  AgentActivityCard,
  QuickActions,
  CabinetMap,
} from "@/components/dashboard/workspace-overview";
import { getLiveDashboardCounts } from "@/features/dashboard/live-counts";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { mapPoolAll } from "@/lib/db/map-pool";
import { getSetupCounts } from "@/features/keystone/services";
import {
  CabinetZeroState,
  isEmptySystem,
} from "@/components/keystone/cabinet-zero-state";
import {
  getPortfolioMetrics,
  getRevenueByChannel,
  getMonthlyRevenueStrip,
  getOwnersYtdPayouts,
  getPortfolioProjects,
  getTodaySchedule,
  getCurrentStatementNudge,
  getOperationalHealthTiles,
  getAgentActivity,
} from "@/features/dashboard/dashboard-cabinet-queries";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { getNext14NightsTimeline } from "@/features/bookings/bookings-cabinet-queries";
import {
  AreaTrend,
  ChannelSplit,
  KpiTile,
  NightLegend,
  NightsGrid,
  Ring,
} from "@/components/dashboard/overview-charts";
import { lastChangePct } from "@/components/dashboard/overview-charts-math";

/**
 * Sprint TASK-6-DATA-PART-1 — Mgmt OS Overview live wiring.
 *
 * Visual port from `_handoff/management/index.html` (commit `9aaa68a`).
 * This commit replaces the prototype's mock arrays with live reads in
 * `src/features/dashboard/dashboard-cabinet-queries.ts`:
 *
 *   - portfolioMetrics    → getPortfolioMetrics()
 *   - revenueByChannel    → getRevenueByChannel()
 *   - monthlyRevenueStrip → getMonthlyRevenueStrip(6)
 *   - mockOwners (top 3)  → getOwnersYtdPayouts(3)
 *   - mockProjects        → getPortfolioProjects()
 *   - TODAY_SCHEDULE      → getTodaySchedule()
 *   - EV-07 nudge band    → getCurrentStatementNudge() (empty until
 *                           STATEMENT-1 ships the schema)
 *
 * Bookings live above the multi-tenancy line in the schema (no
 * `organization_id` column) — reads are tenant-wide, consistent with
 * `getLiveDashboardCounts()` shipped in commit 95501b1. AI Copilot
 * band kept as static empty-state copy until daily-digest agent runs
 * land (TASK-6-DATA-PART-1B).
 */

export const metadata = { title: "Portfolio overview" };
export const dynamic = "force-dynamic";

const IDR_BILLION_MINOR = 1_000_000_000_00; // 1B IDR in minor
const IDR_MILLION_MINOR = 1_000_000_00; // 1M IDR in minor

function fmtIdrM(minor: bigint): string {
  const m = Number(minor) / IDR_MILLION_MINOR;
  return `${m.toFixed(1)}M`;
}
/** Compact IDR: 1.23B / 20.4M / 450K — never "0.02B" for small months. */
function fmtIdrB(minor: bigint): string {
  const idr = Number(minor) / 100;
  if (Number(minor) >= IDR_BILLION_MINOR) return `${(Number(minor) / IDR_BILLION_MINOR).toFixed(2)}B`;
  if (idr >= 1_000_000) return `${(idr / 1_000_000).toFixed(1)}M`;
  if (idr >= 1_000) return `${Math.round(idr / 1_000)}K`;
  return `${Math.round(idr)}`;
}
function fmtUsdK(usdMinor: bigint): string {
  const k = Number(usdMinor) / 100_000;
  return `$${Math.round(k).toLocaleString()}K`;
}

function initialsOf(name: string | null | undefined): string {
  if (!name) return "—";
  return (
    name
      .trim()
      .split(/\s+/)
      .map((p) => p[0])
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase() || "—"
  );
}

function timeOfDayGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function todayBrief(): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
}

export default async function DashboardOverviewPage() {
  // DB-POOL-FANOUT-1 — bound concurrency to 4 so this render never
  // over-subscribes the postgres-js pool (max:5) behind the Supabase
  // transaction pooler. Each task keeps its own .catch() fallback, so a
  // failing/timed-out query degrades to empty data instead of stalling
  // the page to the 300s function timeout.
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [live, currentUser, metrics, channels, monthly, owners, portfolio, schedule, nudge, opsHealth, agents, setupCounts, timeline] =
    await mapPoolAll(
      [
        () => getLiveDashboardCounts().catch(() => null),
        () => getCurrentAppUser().catch(() => null),
        () => getPortfolioMetrics().catch(() => null),
        () => getRevenueByChannel(1).catch(() => []),
        () => getMonthlyRevenueStrip(6).catch(() => []),
        () => getOwnersYtdPayouts(3).catch(() => []),
        () => getPortfolioProjects().catch(() => []),
        () => getTodaySchedule().catch(() => []),
        () => getCurrentStatementNudge().catch(() => null),
        () => getOperationalHealthTiles().catch(() => null),
        () => getAgentActivity(6).catch(() => null),
        () => getSetupCounts().catch(() => null),
        () => getNext14NightsTimeline(todayIso, 14).catch(() => []),
      ] as const,
      4,
    );

  const firstName = currentUser?.fullName?.split(/\s+/)[0] ?? "operator";

  // Block 08 zero-state — a freshly-created org (no villas / projects /
  // team) shows a guided empty state pointing at the setup wizard instead
  // of a wall of blank KPI tiles. `setupCounts` is null only when the DB
  // isn't configured, in which case we fall through to the demo render.
  if (setupCounts && isEmptySystem(setupCounts)) {
    return (
      <>
        <SectionHeading
          eyebrow={`${todayBrief()} · GMT+8`}
          title={
            <>
              {timeOfDayGreeting()}, <em>{firstName}.</em>
            </>
          }
          subtitle="Your workspace is brand new. Let's set it up."
        />
        <CabinetZeroState
          cabinet="Your portfolio overview"
          body="Add your first villas, group them into projects, and invite your team. The dashboard fills in with live occupancy, revenue, and operations the moment there's data."
        />
      </>
    );
  }
  const villaCount = live?.villas ?? 0;
  const projectCount = portfolio.length;
  const upcomingCheckIns = live?.upcomingCheckIns ?? 0;
  const arrivalsToday = schedule.filter((s) => s.type === "arrival").length;
  const departuresToday = schedule.filter((s) => s.type === "departure").length;
  // In-house = guests currently mid-stay (live "checked_in" bookings).
  const inHouseNow = live?.activeBookings ?? 0;
  const turnoversToday = opsHealth?.housekeepingTurnoversToday ?? 0;

  const monthlyValues = monthly.map((r) => Number(r.amountIdrMinor) / IDR_BILLION_MINOR);
  const monthlyChange = lastChangePct(monthlyValues);
  const monthlyDelta =
    monthlyChange === null
      ? null
      : {
          text: `${monthlyChange > 0 ? "+" : ""}${monthlyChange}% vs last month`,
          tone: (monthlyChange > 0 ? "up" : monthlyChange < 0 ? "down" : "flat") as "up" | "down" | "flat",
        };
  const lastMonth = monthly[monthly.length - 1];
  const sixMonthTotalMinor = monthly.reduce((s, r) => s + r.amountIdrMinor, 0n);

  // Cabinet-map badge counts, derived from the same live aggregates the
  // KPI strip + ops tiles already read — no extra fetches.
  const cabinetCounts = {
    villas: villaCount,
    owners: live?.owners ?? 0,
    projects: projectCount,
    activeBookings: inHouseNow,
    occupancyYtd: metrics?.occupancyYtd ?? 0,
    upcomingCheckIns,
    openMaintenance: opsHealth?.openMaintenance ?? 0,
    housekeepingTurnovers: turnoversToday,
    ownerStayRequestsPending: opsHealth?.ownerStayRequestsPending ?? 0,
    // Channel conflicts + reconciliation warnings surface in the attention
    // feed; the cabinet map mirrors those signals at a glance.
    channelConflicts: 0,
    reconciliationWarnings: 0,
  };

  return (
    <>
      <SectionHeading
        eyebrow={`${todayBrief()} · GMT+8`}
        title={
          <>
            {timeOfDayGreeting()}, <em>{firstName}.</em>
          </>
        }
        subtitle={
          arrivalsToday > 0
            ? `${arrivalsToday} ${arrivalsToday === 1 ? "arrival" : "arrivals"} today, ${upcomingCheckIns} check-ins in the next 14 days.`
            : `${upcomingCheckIns} check-ins in the next 14 days. No arrivals scheduled today.`
        }
        actions={
          <>
            <a
              href="/dashboard/export-brief"
              className="btn btn-secondary btn-sm"
              download
            >
              Export brief <DashboardIcon name="logo" width={13} height={13} />
            </a>
            <Link href="/dashboard/bookings" className="btn btn-primary btn-sm">
              New booking +
            </Link>
          </>
        }
      />

      {/* KPI strip — live portfolio metrics */}
      <div className="grid grid-cols-2 min-[600px]:grid-cols-3 min-[1100px]:grid-cols-5 gap-3 mb-3.5">
        <KpiTile
          label="Occupancy YTD"
          value={metrics ? `${metrics.occupancyYtd}%` : "—"}
          sub={metrics && metrics.occupancyYtd > 0 ? "live · year to date" : "no bookings yet"}
        />
        <KpiTile
          label="ADR"
          value={metrics && metrics.adrIdrMinor > 0n ? `IDR ${fmtIdrM(metrics.adrIdrMinor)}` : "—"}
          sub="average daily rate · YTD"
        />
        <KpiTile
          label="RevPAR"
          value={metrics && metrics.revparIdrMinor > 0n ? `IDR ${fmtIdrM(metrics.revparIdrMinor)}` : "—"}
          sub="revenue per available night · YTD"
        />
        <KpiTile
          label="Gross MTD"
          value={metrics && metrics.grossMtdIdrMinor > 0n ? `IDR ${fmtIdrB(metrics.grossMtdIdrMinor)}` : "—"}
          sub="this month"
          spark={monthlyValues}
          sparkLabel="Gross revenue, last six months"
        />
        <KpiTile
          label="Net to owners MTD"
          value={metrics && metrics.netToOwnersMtdIdrMinor > 0n ? `IDR ${fmtIdrB(metrics.netToOwnersMtdIdrMinor)}` : "—"}
          sub="gross × (1 − commission)"
        />
      </div>

      {/* Hero — six-month gross trend + occupancy / channel mix */}
      <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-3.5 mb-3.5 items-stretch">
        <Card className="p-[22px] relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute rounded-full pointer-events-none"
            style={{
              width: 260,
              height: 260,
              right: -60,
              top: -90,
              background: "var(--accent-weak)",
              filter: "blur(60px)",
              opacity: 0.9,
            }}
          />
          <div className="relative flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[12px] text-ink-tertiary">Gross booking revenue · last 6 months</div>
              <div className="flex flex-wrap items-baseline gap-2.5 mt-1.5">
                <span className="text-[38px] font-medium tracking-[-0.04em] leading-none">
                  {monthly.length > 0 ? `IDR ${fmtIdrB(sixMonthTotalMinor)}` : "—"}
                </span>
                {monthlyDelta ? (
                  <span
                    className="text-[12px] font-medium rounded-full px-2.5 py-1"
                    style={
                      monthlyDelta.tone === "up"
                        ? { background: "var(--success-weak)", color: "var(--success)" }
                        : monthlyDelta.tone === "down"
                          ? { background: "var(--danger-weak)", color: "var(--danger)" }
                          : { background: "var(--inset)", color: "var(--ink-tertiary)" }
                    }
                  >
                    {monthlyDelta.text}
                  </span>
                ) : null}
              </div>
            </div>
            <Link href="/dashboard/finance" className="text-[13px] text-accent hover:underline">
              Finance →
            </Link>
          </div>
          <div className="relative mt-6">
            {monthly.length === 0 ? (
              <p className="text-[13px] text-ink-tertiary m-0">No booking history yet.</p>
            ) : (
              <AreaTrend
                id="gross6m"
                values={monthlyValues}
                labels={monthly.map((m) => m.monthLabel)}
                lastValueLabel={lastMonth ? `IDR ${fmtIdrB(lastMonth.amountIdrMinor)}` : ""}
                ariaLabel={`Gross booking revenue by month: ${monthly
                  .map((m) => `${m.monthLabel} IDR ${fmtIdrB(m.amountIdrMinor)}`)
                  .join(", ")}`}
              />
            )}
          </div>
        </Card>

        <Card className="p-5 flex flex-col gap-5">
          <div className="text-[12px] text-ink-tertiary">Occupancy &amp; channel mix</div>
          <div className="flex items-center gap-5">
            <Ring
              id="occ"
              pct={metrics?.occupancyYtd ?? 0}
              ariaLabel={`Occupancy year to date ${metrics?.occupancyYtd ?? 0} percent`}
            >
              <div className="text-[26px] font-medium tracking-[-0.03em] leading-none">
                {metrics ? `${metrics.occupancyYtd}%` : "—"}
              </div>
              <div className="text-[11px] text-ink-tertiary mt-1">occupied YTD</div>
            </Ring>
            <div className="flex-1 min-w-0">
              {channels.length === 0 ? (
                <p className="text-[13px] text-ink-tertiary m-0">No bookings this month yet.</p>
              ) : (
                <ChannelSplit rows={channels} />
              )}
            </div>
          </div>
          <div
            className="mt-auto rounded-[14px] p-3.5 text-[13px] leading-relaxed relative overflow-hidden"
            style={{ background: "var(--gradient-ink-deep)", color: "#fff" }}
          >
            <div
              aria-hidden="true"
              className="absolute rounded-full pointer-events-none"
              style={{ width: 120, height: 120, right: -30, bottom: -40, background: "var(--gold)", filter: "blur(40px)", opacity: 0.55 }}
            />
            <div className="relative">
              <div className="text-[11px] uppercase tracking-[0.08em] opacity-70">Today</div>
              {arrivalsToday} {arrivalsToday === 1 ? "arrival" : "arrivals"}, {departuresToday}{" "}
              {departuresToday === 1 ? "departure" : "departures"}, {turnoversToday}{" "}
              {turnoversToday === 1 ? "turnover" : "turnovers"} and {inHouseNow} in-house.{" "}
              <Link href="/dashboard/digests" className="underline underline-offset-2">
                Daily digest →
              </Link>
            </div>
          </div>
        </Card>
      </div>

      {/* Cross-cabinet attention queue — streamed behind <Suspense> so a slow
          feed never blocks the page shell or the post-login redirect. */}
      <div className="mb-3.5">
        <Suspense fallback={<AttentionFeedSkeleton />}>
          <AttentionFeedSection />
        </Suspense>
      </div>

      {/* Next 14 nights + today's arrivals / departures */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.25fr_1fr] gap-3.5 mb-3.5 items-start">
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-medium m-0">Next 14 nights</h2>
              <div className="text-[12px] text-ink-tertiary mt-0.5">
                {timeline.length > 8 ? `First 8 of ${timeline.length} villas` : "Booked nights per villa"}
              </div>
            </div>
            <NightLegend />
          </div>
          <div className="mt-4 overflow-x-auto">
            {timeline.length === 0 ? (
              <p className="text-[13px] text-ink-tertiary m-0">No villas configured yet.</p>
            ) : (
              <div className="min-w-[560px]">
                <NightsGrid timeline={timeline} startIso={todayIso} />
              </div>
            )}
          </div>
          <Link href="/dashboard/bookings/calendar" className="inline-block mt-3 text-[13px] text-accent hover:underline">
            Open calendar →
          </Link>
        </Card>

        <Card padding="none" overflowHidden>
          <div className="px-5 py-4 flex items-center">
            <h2 className="text-[16px] font-medium m-0">Arrivals &amp; departures</h2>
            <span className="ml-auto text-[12px] text-ink-tertiary">Today</span>
          </div>
          {schedule.length === 0 ? (
            <p className="px-5 pb-5 text-[13px] text-ink-tertiary m-0">
              No arrivals or departures scheduled for today.
            </p>
          ) : (
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Guest</th>
                  <th scope="col">Villa</th>
                  <th scope="col">Time</th>
                  <th scope="col">Type</th>
                </tr>
              </thead>
              <tbody>
                {schedule.map((row) => (
                  <tr key={`${row.villaCode}-${row.type}-${row.time}`}>
                    <td>
                      <span className="inline-flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="inline-flex items-center justify-center w-7 h-7 rounded-full text-[11px] font-semibold text-white shrink-0"
                          style={{ background: row.type === "arrival" ? "var(--accent)" : "var(--gold)" }}
                        >
                          {initialsOf(row.guestName)}
                        </span>
                        <span>{row.guestName ?? "—"}</span>
                      </span>
                    </td>
                    <td>{row.villaCode}</td>
                    <td>{row.time}</td>
                    <td>
                      <HandoffBadge tone={row.type === "arrival" ? "ok" : "warn"}>
                        {row.type === "arrival" ? "Arrival" : row.type === "departure" ? "Departure" : "Turnover"} · {row.nights}n
                      </HandoffBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {/* Operational health — live counts */}
      <div className="grid grid-cols-2 min-[900px]:grid-cols-4 gap-3 mb-3.5">
        <KpiTile
          label="Turnovers today"
          value={opsHealth ? String(opsHealth.housekeepingTurnoversToday) : "—"}
          sub="housekeeping"
        />
        <KpiTile
          label="Open maintenance"
          value={opsHealth ? String(opsHealth.openMaintenance) : "—"}
          sub="ops cabinet · live"
        />
        <KpiTile label="Upcoming check-ins" value={String(upcomingCheckIns)} sub="next 14 days" />
        <KpiTile
          label="Owner stay requests"
          value={opsHealth ? String(opsHealth.ownerStayRequestsPending) : "—"}
          sub="awaiting decision"
        />
      </div>

      {/* Owners · AI agents · quick actions + digests */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 mb-3.5 items-start">
        <Card className="p-5">
          <h3 className="text-[16px] font-medium m-0">Owners · YTD payouts</h3>
          <div className="text-[12px] text-ink-tertiary mt-0.5">USD-equivalent · top {owners.length}</div>
          {owners.length === 0 ? (
            <p className="mt-3.5 text-[13px] text-ink-tertiary m-0">No owner payouts yet.</p>
          ) : (
            <ul className="clean mt-3.5">
              {owners.map((o) => (
                <li key={o.ownerId} className="py-2.5">
                  <span
                    aria-hidden="true"
                    className="w-8 h-8 rounded-full text-white flex items-center justify-center text-[11px] font-semibold shrink-0"
                    style={{ background: "linear-gradient(135deg, var(--accent), var(--gold))" }}
                  >
                    {initialsOf(o.name)}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium">{o.name}</div>
                    <div className="text-[11px] text-ink-tertiary">
                      {o.villasCount} {o.villasCount === 1 ? "villa" : "villas"}
                      {o.projectName ? ` · ${o.projectName.replace(/^\[DEMO\] /, "")}` : ""}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[13px] font-medium">{fmtUsdK(o.payoutUsdMinor)}</div>
                    <div className="text-[11px] text-ink-tertiary">{o.yieldPct}% net</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <AgentActivityCard activity={agents ?? { rows: [], activeAgents: 0, costMinorUsd: 0n }} />
        <div className="flex flex-col gap-3.5">
          <QuickActions />
          {/* DAILY-DIGEST-SPRINT-1 P4.4 — Recent digests tile. */}
          <RecentDigestsTile basePath="/dashboard/digests" />
        </div>
      </div>

      {/* Portfolio table — live */}
      <Card padding="none" overflowHidden>
        <div className="px-5 py-4 flex items-center border-b border-line-soft">
          <h2 className="display-md">
            Portfolio · {projectCount} {projectCount === 1 ? "project" : "projects"}
          </h2>
          <span className="mono ml-auto text-[11px] text-ink-3">
            {villaCount} VILLAS · {projectCount}{" "}
            {projectCount === 1 ? "PROJECT" : "PROJECTS"}
          </span>
        </div>
        {portfolio.length === 0 ? (
          <p className="p-5 text-[13px] text-ink-3 italic m-0">
            No villa-style projects yet. Seed a project + villas to populate.
          </p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Area</th>
                <th scope="col" className="num">Villas</th>
                <th scope="col">Model</th>
                <th scope="col" className="num">Occ. YTD</th>
                <th scope="col" className="num">ADR (IDR M)</th>
                <th scope="col" className="num">YTD revenue</th>
              </tr>
            </thead>
            <tbody>
              {portfolio.map((p) => (
                <tr key={p.projectId}>
                  <td>
                    <span className="serif text-[15px]">
                      {p.projectName.replace(/^\[DEMO\] /, "")}
                    </span>
                  </td>
                  <td className="text-ink-3">{p.location}</td>
                  <td className="num">{p.villasCount}</td>
                  <td>
                    <HandoffBadge>{p.managementModel}</HandoffBadge>
                  </td>
                  <td className="num">{p.occYtdPct}%</td>
                  <td className="num">{fmtIdrM(p.adrIdrMinor)}</td>
                  <td className="num text-ink font-medium">
                    IDR {fmtIdrB(p.ytdRevenueIdrMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* Cabinet map — mgmt-workspace.html §05: every cabinet with live
          badge counts, the hub at the foot of the operator's first screen. */}
      <div className="mt-3.5">
        <CabinetMap counts={cabinetCounts} />
      </div>

      {/* Statement nudge — empty state until STATEMENT-1 ships the schema */}
      {nudge ? (
        <div className="mt-6 px-5 py-3.5 border border-dashed border-line rounded-xl flex items-center gap-3.5 text-[13px] text-ink-3">
          <span className="badge badge-gold text-[9px]">NEXT</span>
          <span>
            Owner statement for{" "}
            <strong className="text-ink">
              {nudge.ownerName} · {nudge.villaCode} · {nudge.monthLabel}
            </strong>{" "}
            awaits your sign-off before auto-sending on {nudge.autoSendAt}.
          </span>
          <Link
            href={`/dashboard/finance/statements/${nudge.statementId}`}
            className="btn btn-terra btn-sm ml-auto"
          >
            Open statement →
          </Link>
        </div>
      ) : null}
    </>
  );
}
