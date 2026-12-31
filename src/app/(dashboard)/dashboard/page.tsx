import { pageOpener } from "@/features/keystone/section-gate";
import { humanize, showDate } from "@/lib/display";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight, Download, MapPin } from "lucide-react";
import {
  SectionHeading,
  HandoffBadge,
} from "@/components/dashboard/primitives";
import {
  AttentionFeedSection,
  AttentionFeedSkeleton,
} from "@/components/dashboard/attention-feed-section";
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
  getYearOnYear,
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
import { baliDate } from "@/features/availability/villa-availability";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { redirect } from "next/navigation";
import { baliGreeting } from "@/lib/greeting";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { roleHomeFor } from "@/features/workspace/role-home";
import { deskAccess, RoleHomePage, TodayBoard, TodayFigures } from "@/components/dashboard/role-home";
import { loadDesk } from "@/features/front-office/desk";
import { WaitingRequests } from "@/components/dashboard/waiting-requests";
import { DeskSwitch } from "@/components/front-office/desk-switch";
import { getNext14NightsTimeline } from "@/features/bookings/bookings-cabinet-queries";
import {
  ChannelSplit,
  NightLegend,
  NightsGrid,
  Ring,
} from "@/components/dashboard/overview-charts";
import {
  AttentionHero,
  PhotoKpi,
  RevenueHero,
} from "@/components/dashboard/overview-v3/overview-top";
import { YearOnYearCard } from "@/components/dashboard/year-on-year-card";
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
 *   - mockOwners (top 3)  → getOwnersYtdPayouts(5)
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

function todayBrief(): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
}

/**
 * With the manager's desk switched on for the company, the desk is first and
 * streams on its own; the overview follows below it. Switched off, the page is
 * the overview alone.
 */
export default async function DashboardOverviewPage() {
  const ctx = await getCurrentUserContext();
  const organizationId = ctx.mode === "demo" || ctx.isInternal ? await requireOrgId().catch(() => null) : null;
  if (!organizationId) return <Overview />;
  const home = ctx.mode === "demo" || ctx.isOrgAdmin || ctx.isSuperAdmin ? null : roleHomeFor(ctx.roles);
  if (home === "field") redirect("/field");
  if (home) {
    return (
      <RoleHomePage home={home} ctx={ctx} organizationId={organizationId} access={await deskAccess(ctx)}>
        {home.overview
          ? (after) => (
              <Suspense fallback={<p className="text-[14px] text-ink-tertiary">Loading the portfolio overview…</p>}>
                <Overview withDesk={{ after }} />
              </Suspense>
            )
          : undefined}
      </RoleHomePage>
    );
  }
  const tools = await getWorkTools(organizationId).catch(() => ({ managerDesk: false }));
  const canSwitch = hasPermission(ctx, "channels.write");
  // A brand-new company has no morning yet: the overview's setup guide is the useful page.
  const setupCounts = tools.managerDesk ? await getSetupCounts().catch(() => null) : null;
  if (!tools.managerDesk || (setupCounts && isEmptySystem(setupCounts))) {
    return (
      <>
        {canSwitch && <DeskSwitch on={tools.managerDesk} />}
        <Overview />
      </>
    );
  }

  const access = await deskAccess(ctx);
  const desk = loadDesk(organizationId, access);
  const canMoney = hasPermission(ctx, "finance.read");
  const firstName = ctx.appUser?.fullName?.split(/\s+/)[0] ?? "operator";
  return (
    <div className="role-home">
      <PortalHeading
        photo="villa-hillside"
        title={
          <>
            {baliGreeting()}, <em>{firstName}</em>
          </>
        }
        lead={`${todayBrief()}. Today first, then the portfolio.`}
        actions={
          <>
            {canMoney && <ExportBrief />}
            {access.checkin && (
              <Link href="/dashboard/bookings/new" className="btn btn-primary">
                New booking
              </Link>
            )}
          </>
        }
      >
        <TodayFigures desk={desk} ids={["arrivals", "departures", "cleaning", "guests"]} />
      </PortalHeading>
      <Suspense fallback={null}>
        <WaitingRequests ctx={ctx} organizationId={organizationId} />
      </Suspense>
      <div className="mt-4">
        <TodayBoard desk={desk} access={access} />
      </div>
      <Suspense fallback={<p className="text-[13px] text-ink-tertiary">Loading the portfolio overview…</p>}>
        <Overview withDesk={{ after: desk }} />
      </Suspense>
      {canSwitch && <DeskSwitch on />}
    </div>
  );
}

function ExportBrief() {
  return (
    <a href="/dashboard/export-brief" className="btn btn-secondary" download>
      <Download width={16} height={16} aria-hidden /> Export brief
    </a>
  );
}

/**
 * `withDesk`: the desk above already has the heading and today's arrivals.
 * Revenue is read and shown only for roles with access to finance.
 */
async function Overview({ withDesk }: { withDesk?: { after: Promise<unknown> } } = {}) {
  // The desk gets the database first.
  await withDesk?.after.catch(() => null);
  const ctx = await getCurrentUserContext();
  const money = hasPermission(ctx, "finance.read");
  const organizationId = withDesk ? null : await requireOrgId().catch(() => null);
  // DB-POOL-FANOUT-1 — bound concurrency to 4 so this render never
  // over-subscribes the postgres-js pool (max:5) behind the Supabase
  // transaction pooler. Each task keeps its own .catch() fallback, so a
  // failing/timed-out query degrades to empty data instead of stalling
  // the page to the 300s function timeout.
  const todayIso = baliDate();
  const [live, currentUser, metrics, channels, monthly, owners, portfolio, schedule, nudge, opsHealth, agents, setupCounts, timeline, yearly] =
    await mapPoolAll(
      [
        () => getLiveDashboardCounts().catch(() => null),
        () => getCurrentAppUser().catch(() => null),
        () => getPortfolioMetrics().catch(() => null),
        () => (money ? getRevenueByChannel(1).catch(() => []) : Promise.resolve([])),
        () => (money ? getMonthlyRevenueStrip(6).catch(() => []) : Promise.resolve([])),
        () => (money ? getOwnersYtdPayouts(5).catch(() => []) : Promise.resolve([])),
        () => getPortfolioProjects().catch(() => []),
        () => getTodaySchedule().catch(() => []),
        () => (money ? getCurrentStatementNudge().catch(() => null) : Promise.resolve(null)),
        () => getOperationalHealthTiles().catch(() => null),
        () => getAgentActivity(5).catch(() => null),
        () => getSetupCounts().catch(() => null),
        () => getNext14NightsTimeline(todayIso, 14).catch(() => []),
        () => (money ? getYearOnYear().catch(() => null) : Promise.resolve(null)),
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
              {baliGreeting()}, <em>{firstName}.</em>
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
  const sixMonthTotalMinor = monthly.reduce((s, r) => s + r.amountIdrMinor, 0n);

  const openMaintenance = opsHealth?.openMaintenance ?? 0;
  const stayRequests = opsHealth?.ownerStayRequestsPending ?? 0;
  const attentionItems: { text: string; href: string }[] = [];
  if (nudge && money) {
    attentionItems.push({
      text: `Owner statement for ${nudge.ownerName} · ${nudge.villaCode} awaits sign-off`,
      href: `/dashboard/finance/statements/${nudge.statementId}`,
    });
  }
  if (stayRequests > 0) {
    attentionItems.push({
      text: `${stayRequests} owner stay ${stayRequests === 1 ? "request" : "requests"} awaiting decision`,
      href: "/dashboard/owner-stays",
    });
  }
  if (openMaintenance > 0) {
    attentionItems.push({
      text: `${openMaintenance} open maintenance ${openMaintenance === 1 ? "ticket" : "tickets"}`,
      href: "/dashboard/operations",
    });
  }

  // Notes in the cabinet list, derived from the same live aggregates the
  // KPI strip + ops tiles already read — no extra fetches.
  const cabinetCounts = {
    villas: villaCount,
    owners: live?.owners ?? 0,
    projects: projectCount,
    activeBookings: inHouseNow,
    occupancyYtd: metrics?.occupancyYtd ?? 0,
    upcomingCheckIns,
    openMaintenance: opsHealth?.openMaintenance ?? 0,
    ownerStayRequestsPending: opsHealth?.ownerStayRequestsPending ?? 0,
  };

  return (
    <>
      {!withDesk && (
        <SectionHeading
          eyebrow={`${todayBrief()} · GMT+8`}
          title={
            <>
              {baliGreeting()}, <em>{firstName}.</em>
            </>
          }
          subtitle={
            arrivalsToday > 0
              ? `${arrivalsToday} ${arrivalsToday === 1 ? "arrival" : "arrivals"} today, ${upcomingCheckIns} check-ins in the next 14 days.`
              : `${upcomingCheckIns} check-ins in the next 14 days. No arrivals scheduled today.`
          }
          actions={
            <>
              {money && <ExportBrief />}
              <Link href="/dashboard/bookings" className="btn btn-primary btn-sm">
                New booking
              </Link>
            </>
          }
        />
      )}
      {!withDesk && organizationId && (
        <Suspense fallback={null}>
          <WaitingRequests ctx={ctx} organizationId={organizationId} />
        </Suspense>
      )}

      <div className="bento">
        {money && (
          <div className="b8">
            <RevenueHero
              total={monthly.length > 0 ? fmtIdrB(sixMonthTotalMinor) : null}
              delta={monthlyDelta}
              bars={monthly.map((m) => ({
                label: m.monthLabel,
                value: Number(m.amountIdrMinor),
                display: `IDR ${fmtIdrB(m.amountIdrMinor)}`,
              }))}
              barsAria={`Gross booking revenue by month: ${monthly
                .map((m) => `${m.monthLabel} IDR ${fmtIdrB(m.amountIdrMinor)}`)
                .join(", ")}`}
            />
          </div>
        )}
        {!withDesk && (
          <div className="b4">
            <AttentionHero
              pills={[
                { text: `${arrivalsToday} ${arrivalsToday === 1 ? "arrival" : "arrivals"}` },
                { text: `${departuresToday} ${departuresToday === 1 ? "departure" : "departures"}` },
                ...(openMaintenance > 0 ? [{ text: `${openMaintenance} open maintenance`, warm: true }] : []),
              ]}
              headline={`${arrivalsToday} ${arrivalsToday === 1 ? "arrival" : "arrivals"}, ${departuresToday} ${
                departuresToday === 1 ? "departure" : "departures"
              }, ${turnoversToday} ${turnoversToday === 1 ? "turnover" : "turnovers"} and ${inHouseNow} in-house today.`}
              items={attentionItems}
              ctaHref="/dashboard/digests"
              ctaLabel="Open daily digest"
            />
          </div>
        )}
        <section className="soft-card b4">
          <div className="soft-head">
            <div>
              <h2>Occupancy</h2>
              <p>This year</p>
            </div>
            <Link href="/dashboard/bookings/calendar">Calendar</Link>
          </div>
          <div className="occ">
            <Ring id="occ" pct={metrics?.occupancyYtd ?? 0} size={168} stroke={12} ariaLabel={`Occupancy year to date ${metrics?.occupancyYtd ?? 0} percent`}>
              <div className="tx-serif text-[40px] leading-none">{metrics ? `${metrics.occupancyYtd}%` : "—"}</div>
              <div className="mt-1.5 text-[13px] text-ink-tertiary">of nights sold</div>
            </Ring>
            {money &&
              (channels.length === 0 ? (
                <p className="soft-none">No bookings this month yet.</p>
              ) : (
                <div className="w-full">
                  <p className="m-0 mb-3 text-[13px] text-ink-tertiary">Where this month&apos;s revenue comes from</p>
                  <ChannelSplit rows={channels} />
                </div>
              ))}
          </div>
        </section>

        {money && (
          <>
            <div className="b4">
              <PhotoKpi
                label="Gross this month"
                value={metrics && metrics.grossMtdIdrMinor > 0n ? `IDR ${fmtIdrB(metrics.grossMtdIdrMinor)}` : "—"}
                note="Stays that start this month"
                image="/os/bali-coast.jpg"
                href="/dashboard/finance"
                chip={monthlyChange === null ? null : `${monthlyChange > 0 ? "+" : ""}${monthlyChange}%`}
              />
            </div>
            <div className="b4">
              <PhotoKpi
                label="Net to owners this month"
                value={metrics && metrics.netToOwnersMtdIdrMinor > 0n ? `IDR ${fmtIdrB(metrics.netToOwnersMtdIdrMinor)}` : "—"}
                note="After your management fee"
                image="/os/villa-courtyard.webp"
                href="/dashboard/owners"
              />
            </div>
            <div className="b4 figs">
              <Figure
                label="Average night (ADR)"
                value={metrics && metrics.adrIdrMinor > 0n ? `IDR ${fmtIdrM(metrics.adrIdrMinor)}` : "—"}
                note="Sold nights, this year"
              />
              <Figure
                label="Per available night (RevPAR)"
                value={metrics && metrics.revparIdrMinor > 0n ? `IDR ${fmtIdrM(metrics.revparIdrMinor)}` : "—"}
                note="All nights, sold or empty"
              />
            </div>
            <div className="b8">
              <YearOnYearCard data={yearly} />
            </div>
          </>
        )}
        <div className={money ? "b4 figs two" : "b8 figs two"}>
          <Figure label="Turnovers" value={opsHealth ? String(turnoversToday) : "—"} note="Today" href="/dashboard/operations/turnovers" />
          <Figure label="Repairs" value={opsHealth ? String(openMaintenance) : "—"} note="Open" href="/dashboard/operations" />
          <Figure label="Check-ins" value={String(upcomingCheckIns)} note="Next 14 days" href="/dashboard/front-office" />
          <Figure label="Owner stays" value={opsHealth ? String(stayRequests) : "—"} note="To decide" href="/dashboard/owner-stays" />
        </div>

        <section className="soft-card b8">
          <div className="soft-head">
            <div>
              <h2>Next <em>14 nights</em></h2>
              <p>{timeline.length > 8 ? `First 8 of ${timeline.length} villas` : "Booked nights by villa"}</p>
            </div>
            <Link href="/dashboard/bookings/calendar">Open calendar</Link>
          </div>
          <div className="overflow-x-auto">
            {timeline.length === 0 ? (
              <p className="soft-none">No villas yet.</p>
            ) : (
              <div className="min-w-[560px]">
                <NightsGrid timeline={timeline} startIso={todayIso} />
              </div>
            )}
          </div>
          <div className="mt-auto pt-4"><NightLegend /></div>
        </section>
        {/* Streamed on its own, so a slow source never blocks the page. */}
        <div className="b4">
          <Suspense fallback={<AttentionFeedSkeleton />}>
            <AttentionFeedSection />
          </Suspense>
        </div>

        {!withDesk && (
          <section className="soft-card">
            <div className="soft-head">
              <div>
                <h2>Arrivals and departures</h2>
                <p>Today</p>
              </div>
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
          </section>
        )}

        {money && (
          <section className="soft-card b6">
            <div className="soft-head">
              <div>
                <h2>Owners</h2>
                <p>Paid out this year, in US dollars</p>
              </div>
              <Link href="/dashboard/owners">View all</Link>
            </div>
            {owners.length === 0 ? (
              <p className="soft-none">No owner payouts yet.</p>
            ) : (
              <ul className="soft-list">
                {owners.map((o) => (
                  <li key={o.ownerId}>
                    <span className="tile round" aria-hidden>{initialsOf(o.name)}</span>
                    <span className="t">
                      <b>{o.name}</b>
                      <small>
                        {o.villasCount} {o.villasCount === 1 ? "villa" : "villas"}
                        {o.projectName ? `, ${o.projectName.replace(/^\[DEMO\] /, "")}` : ""}
                      </small>
                    </span>
                    <span className="r">
                      <b>{fmtUsdK(o.payoutUsdMinor)}</b>
                      <small>{o.yieldPct}% net</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <div className={money ? "b6" : undefined}>
          <AgentActivityCard activity={agents ?? { rows: [], activeAgents: 0, costMinorUsd: 0n }} />
        </div>
        <RecentDigestsTile product="management" basePath="/dashboard/digests" />

        <QuickActions />

        <section className="soft-card">
          <div className="soft-head">
            <div>
              <h2>Your <em>portfolio</em></h2>
              <p>
                {projectCount} {projectCount === 1 ? "project" : "projects"}, {villaCount} {villaCount === 1 ? "villa" : "villas"}
              </p>
            </div>
            <Link href="/dashboard/projects">All projects</Link>
          </div>
          {portfolio.length === 0 ? (
            <p className="soft-none">No projects with villas yet.</p>
          ) : (
            <ul className="folio" data-short={money ? undefined : ""}>
              {portfolio.map((p) => (
                <li key={p.projectId}>
                  <div className="who">
                    <b>{p.projectName.replace(/^\[DEMO\] /, "")}</b>
                    <small>
                      <MapPin width={14} height={14} aria-hidden />
                      {p.location}, {p.villasCount} {p.villasCount === 1 ? "villa" : "villas"}, {String(humanize(p.managementModel)).toLowerCase()}
                    </small>
                  </div>
                  <div className="occ-bar">
                    <span>Occupancy <b>{p.occYtdPct}%</b></span>
                    <i aria-hidden><u style={{ width: `${Math.min(100, p.occYtdPct)}%` }} /></i>
                  </div>
                  {money && (
                    <>
                      <div className="num"><small>Average night</small><b>IDR {fmtIdrM(p.adrIdrMinor)}</b></div>
                      <div className="num"><small>Revenue this year</small><b>IDR {fmtIdrB(p.ytdRevenueIdrMinor)}</b></div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <CabinetMap counts={cabinetCounts} />

        {nudge && money ? (
          <div className="next-step">
            <div>
              <h2>{nudge.ownerName}, <em>{nudge.villaCode}</em></h2>
              <p>
                The statement for {nudge.monthLabel} waits for your sign-off. It is sent automatically on {showDate(nudge.autoSendAt)}.
              </p>
            </div>
            <Link href={`/dashboard/finance/statements/${nudge.statementId}`}>
              Open statement
            </Link>
          </div>
        ) : null}
      </div>
    </>
  );
}

async function Figure({ label, value, note, href: to }: { label: string; value: string; note: string; href?: string }) {
  const href = to && (await pageOpener())(to) ? to : undefined;
  const body = (
    <>
      <span className="k">{label}{href && <ArrowUpRight width={16} height={16} aria-hidden />}</span>
      <span className="v">{value}</span>
      <span className="s">{note}</span>
    </>
  );
  return href ? <Link href={href} className="fig">{body}</Link> : <div className="fig">{body}</div>;
}
