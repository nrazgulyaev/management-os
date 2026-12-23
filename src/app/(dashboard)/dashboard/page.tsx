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
import { baliDate } from "@/features/availability/villa-availability";
import { getCurrentUserContext, hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { inboxAccess } from "@/features/inbox/inbox-access";
import { loadDesk, type DeskAccess } from "@/features/front-office/desk";
import { DeskBoard, DeskSkeleton } from "@/components/front-office/desk";
import { DeskSwitch } from "@/components/front-office/desk-switch";
import { getNext14NightsTimeline } from "@/features/bookings/bookings-cabinet-queries";
import {
  ChannelSplit,
  KpiTile,
  NightLegend,
  NightsGrid,
  Ring,
} from "@/components/dashboard/overview-charts";
import {
  AttentionHero,
  PhotoKpi,
  RevenueHero,
} from "@/components/dashboard/overview-v3/overview-top";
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
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: APP_TIME_ZONE, hour: "2-digit", hourCycle: "h23" }).format(new Date()),
  );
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

/**
 * With the manager's desk switched on for the company, the desk is first and
 * streams on its own; the overview follows below it. Switched off, the page is
 * the overview alone.
 */
export default async function DashboardOverviewPage() {
  const ctx = await getCurrentUserContext();
  const organizationId = ctx.mode === "demo" || ctx.isInternal ? await requireOrgId().catch(() => null) : null;
  if (!organizationId) return <Overview />;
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
    <>
      <SectionHeading
        eyebrow={`${todayBrief()} · GMT+8`}
        title={
          <>
            {timeOfDayGreeting()}, <em>{firstName}.</em>
          </>
        }
        subtitle="Your morning round, then the portfolio."
        actions={
          <>
            {canMoney && <ExportBrief />}
            {access.checkin && (
              <Link href="/dashboard/bookings/new" className="btn btn-primary btn-sm">
                New booking +
              </Link>
            )}
          </>
        }
      />
      <Suspense fallback={<DeskSkeleton />}>
        <DeskSection desk={desk} access={access} />
      </Suspense>
      <Suspense fallback={<p className="text-[13px] text-ink-tertiary">Loading the portfolio overview…</p>}>
        <Overview withDesk={{ after: desk }} />
      </Suspense>
      {canSwitch && <DeskSwitch on />}
    </>
  );
}

async function deskAccess(ctx: CurrentUserContext): Promise<DeskAccess> {
  return {
    bookings: hasPermission(ctx, "bookings.read"),
    checkin: hasPermission(ctx, "bookings.write"),
    cleaning: hasPermission(ctx, "operations.read"),
    assign: hasPermission(ctx, "operations.assign"),
    complete: hasPermission(ctx, "operations.write"),
    money: hasPermission(ctx, "finance.read") || hasPermission(ctx, "bookings.write"),
    channels: hasPermission(ctx, "channels.read"),
    payments: hasPermission(ctx, "direct_booking.deposit.read"),
    inbox: (await inboxAccess()).read,
  };
}

async function DeskSection({ desk, access }: { desk: ReturnType<typeof loadDesk>; access: DeskAccess }) {
  const data = await desk.catch((e) => {
    console.error("[dashboard] desk failed", e);
    return null;
  });
  if (!data) {
    return (
      <p role="alert" className="mb-6 text-[14px] text-danger">
        Today&apos;s desk could not be loaded. Reload the page before you rely on it.
      </p>
    );
  }
  return <DeskBoard desk={data} access={access} />;
}

function ExportBrief() {
  return (
    <a href="/dashboard/export-brief" className="btn btn-secondary btn-sm" download>
      Export brief <DashboardIcon name="logo" width={13} height={13} />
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
  const money = hasPermission(await getCurrentUserContext(), "finance.read");
  // DB-POOL-FANOUT-1 — bound concurrency to 4 so this render never
  // over-subscribes the postgres-js pool (max:5) behind the Supabase
  // transaction pooler. Each task keeps its own .catch() fallback, so a
  // failing/timed-out query degrades to empty data instead of stalling
  // the page to the 300s function timeout.
  const todayIso = baliDate();
  const [live, currentUser, metrics, channels, monthly, owners, portfolio, schedule, nudge, opsHealth, agents, setupCounts, timeline] =
    await mapPoolAll(
      [
        () => getLiveDashboardCounts().catch(() => null),
        () => getCurrentAppUser().catch(() => null),
        () => getPortfolioMetrics().catch(() => null),
        () => (money ? getRevenueByChannel(1).catch(() => []) : Promise.resolve([])),
        () => (money ? getMonthlyRevenueStrip(6).catch(() => []) : Promise.resolve([])),
        () => (money ? getOwnersYtdPayouts(3).catch(() => []) : Promise.resolve([])),
        () => getPortfolioProjects().catch(() => []),
        () => getTodaySchedule().catch(() => []),
        () => (money ? getCurrentStatementNudge().catch(() => null) : Promise.resolve(null)),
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
      href: "/dashboard/owner-stays/requests",
    });
  }
  if (openMaintenance > 0) {
    attentionItems.push({
      text: `${openMaintenance} open maintenance ${openMaintenance === 1 ? "ticket" : "tickets"}`,
      href: "/dashboard/operations",
    });
  }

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
      {!withDesk && (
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
              {money && <ExportBrief />}
              <Link href="/dashboard/bookings" className="btn btn-primary btn-sm">
                New booking +
              </Link>
            </>
          }
        />
      )}

      {/* Tropical hospitality top: revenue hero + attention hero */}
      <div
        className={`grid gap-5 items-stretch ${money || !withDesk ? "mb-5" : ""} ${
          withDesk || !money ? "" : "grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] min-[1100px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        }`}
      >
        {money && (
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
        )}
        {!withDesk && (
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
        )}
      </div>

      {/* Photo KPI cards — live portfolio metrics */}
      <div
        className={`grid gap-5 mb-5 ${money ? "grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))]" : "grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))]"}`}
      >
        <PhotoKpi
          label="Occupancy YTD"
          value={metrics ? `${metrics.occupancyYtd}%` : "—"}
          note={metrics && metrics.occupancyYtd > 0 ? "live · year to date" : "no bookings yet"}
          image="/os/bali-coast.jpg"
          href="/dashboard/bookings/calendar"
        />
        {money && (
          <>
            <PhotoKpi
              label="Gross MTD"
              value={metrics && metrics.grossMtdIdrMinor > 0n ? `IDR ${fmtIdrB(metrics.grossMtdIdrMinor)}` : "—"}
              note="this month"
              image="/os/villa-hillside.webp"
              href="/dashboard/finance"
              chip={monthlyChange === null ? null : `${monthlyChange > 0 ? "+" : ""}${monthlyChange}%`}
            />
            <PhotoKpi
              label="Net to owners MTD"
              value={metrics && metrics.netToOwnersMtdIdrMinor > 0n ? `IDR ${fmtIdrB(metrics.netToOwnersMtdIdrMinor)}` : "—"}
              note="gross × (1 − commission)"
              image="/os/villa-courtyard.webp"
              href="/dashboard/owners"
            />
          </>
        )}
      </div>

      {/* Rate metrics + occupancy / channel mix */}
      <div className="grid gap-3.5 mb-3.5 items-stretch grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))]">
        {money && (
          <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] content-start">
            <KpiTile
              label="ADR"
              value={metrics && metrics.adrIdrMinor > 0n ? `IDR ${fmtIdrM(metrics.adrIdrMinor)}` : "—"}
              sub="average daily rate · YTD"
            />
            <KpiTile
              label="RevPAR"
              value={metrics && metrics.revparIdrMinor > 0n ? `IDR ${fmtIdrM(metrics.revparIdrMinor)}` : "—"}
              sub="revenue per available night · YTD"
              spark={monthlyValues}
              sparkLabel="Gross revenue, last six months"
            />
          </div>
        )}
        <Card className="p-5 flex flex-col gap-5">
          <div className="text-[12px] text-ink-tertiary">{money ? "Occupancy & channel mix" : "Occupancy"}</div>
          <div className="flex flex-wrap items-center gap-5">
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
            <div className="flex-1 min-w-[min(100%,160px)]">
              {!money ? (
                <p className="text-[13px] text-ink-tertiary m-0">Share of nights sold this year.</p>
              ) : channels.length === 0 ? (
                <p className="text-[13px] text-ink-tertiary m-0">No bookings this month yet.</p>
              ) : (
                <ChannelSplit rows={channels} />
              )}
            </div>
          </div>
          <Link href="/dashboard/digests" className="inline-flex items-center min-h-[44px] text-[13px] text-accent hover:underline">
            Daily digest →
          </Link>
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
      <div
        className={`grid grid-cols-1 gap-3.5 mb-3.5 items-start ${withDesk ? "" : "xl:grid-cols-[1.25fr_1fr]"}`}
      >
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

        {!withDesk && (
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
        )}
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
      <div className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 mb-3.5 items-start ${money ? "xl:grid-cols-3" : ""}`}>
        {money && (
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
        )}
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
                {money && <th scope="col" className="num">ADR (IDR M)</th>}
                {money && <th scope="col" className="num">YTD revenue</th>}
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
                  {money && <td className="num">{fmtIdrM(p.adrIdrMinor)}</td>}
                  {money && (
                    <td className="num text-ink font-medium">
                      IDR {fmtIdrB(p.ytdRevenueIdrMinor)}
                    </td>
                  )}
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
      {nudge && money ? (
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
