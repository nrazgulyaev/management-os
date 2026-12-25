import { humanize, showDate, showMoment } from "@/lib/display";
import Link from "next/link";
import {
  ArrowLeftRight, Building2, Calculator, Check, ClipboardList, PackageMinus, PackageX, ShieldAlert, Sparkles, TriangleAlert, Truck, type LucideIcon,
} from "lucide-react";
import { RecentDigestsTile } from "@/components/digests/recent-digests-tile";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { baliGreeting, baliToday } from "@/lib/greeting";
import { mapPoolAll } from "@/lib/db/map-pool";
import {
  getActiveProjectsRollup,
  getTeamRoster,
  getLatestQsAnomaly,
  getRiskRadar,
  getSiteActivityFeed,
  getDevPortfolioKpis,
  getProjectProgress,
  getUpcomingTasks,
} from "@/lib/development/server/cabinets/dev-overview-queries";
import { getCfoKpis } from "@/lib/development/server/cabinets/cfo-cabinet-queries";
import { loadWarehouseCabinet } from "@/lib/development/server/cabinets/warehouse-cabinet-queries";
import {
  listRecentSiteReports,
  listSafetyIncidents,
  type SiteReportRow,
  type SafetyIncidentRow,
} from "@/lib/development/server/cabinets/site-supervisor-cabinet-queries";
import {
  LANDING_ROLES,
  LANDING_ROLE_META,
  parseLandingRole,
  getSupervisorLandingSnapshot,
  type SupervisorLandingSnapshot,
} from "@/lib/development/server/workspace/landing-role-views";
import { usdCompact } from "@/lib/development/server/workspace/usd-format";

/**
 * Development OS home. One photo heading with the figures of the chosen role
 * (`?role=`), then building projects with their progress, what needs a person,
 * the sites, the next 30 days, the cost assistant, digests and the team.
 */

export const metadata = { title: "Development OS · Command center" };
export const dynamic = "force-dynamic";

const ROLE_DISPLAY: Record<string, string> = {
  super_admin: "Super admin",
  operator: "Operator",
  director: "Director",
  finance_manager: "Finance Manager",
  project_manager: "Project Manager",
  site_supervisor: "Site Supervisor",
  qs: "QS / Cost Analyst",
  procurement_manager: "Procurement",
  marketing_staff: "Marketing",
  sales_manager: "Sales Manager",
};

type AttnTone = "urgent" | "warn" | "info";

const TILE_TONE: Record<AttnTone, "danger" | "warn" | undefined> = { urgent: "danger", warn: "warn", info: undefined };

interface HomeFigure {
  label: string;
  value: string;
  note: string;
  tone?: "danger" | "warn" | "ok";
}

const count = (n: number | null | undefined) => (n == null ? "—" : String(n));

/** Date square of the lists: "25 / Dec". */
function DateTile({ iso, tone }: { iso: string; tone?: "danger" | "warn" }) {
  const at = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => at.toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
  return (
    <span className="tile date" data-tone={tone} aria-hidden>
      <b>{part({ day: "numeric" })}</b>
      <i>{part({ month: "short" })}</i>
    </span>
  );
}

export default async function DevelopmentOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string }>;
}) {
  // Role switcher (mock §01/§02) — `?role=` searchParam, default PM. Only
  // roles with real backing queries are in `LANDING_ROLES`; no cookie
  // persistence (no such pattern exists in the dev app to reuse).
  const role = parseLandingRole((await searchParams).role);

  const [projects, team, latestAnomaly, risks, siteActivity, kpis, progress, upcoming, me] = await mapPoolAll([
    () => getActiveProjectsRollup().catch(() => []),
    () => getTeamRoster().catch(() => []),
    () => getLatestQsAnomaly().catch(() => null),
    () => getRiskRadar(5).catch(() => []),
    () => getSiteActivityFeed(6).catch(() => []),
    () => getDevPortfolioKpis().catch(() => null),
    () => getProjectProgress().catch(() => null),
    () => getUpcomingTasks(30, 5).catch(() => null),
    () => getCurrentAppUser().catch(() => null),
  ] as const, 4);

  // Role-specific reads — fetched only for the active lens, reusing the
  // existing cabinet queries read-only (CFO money strip, warehouse
  // dock/stock strip, supervisor site snapshot).
  const cfoKpis = role === "cfo" ? await getCfoKpis().catch(() => null) : null;
  const warehouse =
    role === "warehouse" ? await loadWarehouseCabinet().catch(() => null) : null;
  let supervisorSnapshot: SupervisorLandingSnapshot | null = null;
  let safetyIncidents: SafetyIncidentRow[] = [];
  let recentSiteReports: SiteReportRow[] = [];
  if (role === "supervisor") {
    [supervisorSnapshot, safetyIncidents, recentSiteReports] = await mapPoolAll(
      [
        () => getSupervisorLandingSnapshot().catch(() => null),
        () => listSafetyIncidents(8).catch(() => []),
        () => listRecentSiteReports(4).catch(() => []),
      ] as const,
      3,
    );
  }

  const totalVillas = projects.reduce((s, p) => s + p.villaCount, 0);
  const projectCount = projects.length;

  const projectName = (slug: string | null) => (slug ? (projects.find((p) => p.projectCode === slug)?.name ?? slug) : null);
  const progressById = new Map((progress ?? []).map((p) => [p.projectId, p]));

  // Compose the role-aware "attention feed" (mock §02 — the composition
  // swaps per role, never just re-sorts). PM/CFO read the live risk
  // register + most recent QS anomaly; warehouse reads stock alerts +
  // inbound POs + recent movements; supervisor reads open safety
  // incidents + recent site reports. Pure shaping of already-fetched
  // role data — no extra reads here.
  const attentionItems: {
    key: string;
    tone: AttnTone;
    icon: LucideIcon;
    title: string;
    meta: string;
    href: string;
  }[] = [];

  if (role === "warehouse" && warehouse) {
    if (warehouse.zeroStockItemsCount > 0) {
      attentionItems.push({
        key: "zero-stock",
        tone: "urgent",
        icon: PackageX,
        title: `${warehouse.zeroStockItemsCount} ${warehouse.zeroStockItemsCount === 1 ? "item" : "items"} out of stock`,
        meta: "Nothing left to hand out",
        href: "/development-os/inventory/items",
      });
    }
    if (warehouse.lowStockItemsCount > 0) {
      attentionItems.push({
        key: "low-stock",
        tone: "warn",
        icon: PackageMinus,
        title: `${warehouse.lowStockItemsCount} ${warehouse.lowStockItemsCount === 1 ? "item" : "items"} running low`,
        meta: "Time to order more",
        href: "/development-os/inventory/items",
      });
    }
    if (warehouse.pendingDeliveriesCount > 0) {
      attentionItems.push({
        key: "inbound-pos",
        tone: "info",
        icon: Truck,
        title: `${warehouse.pendingDeliveriesCount} ${warehouse.pendingDeliveriesCount === 1 ? "order" : "orders"} on the way`,
        meta: "Ordered or partly delivered",
        href: "/development-os/inventory/receiving",
      });
    }
    for (const m of warehouse.recentMovements.slice(0, 3)) {
      attentionItems.push({
        key: m.id,
        tone: "info",
        icon: ArrowLeftRight,
        title: `${humanize(m.movementType)}: ${m.itemName ?? "item"}`,
        meta: `${Number(m.quantity).toLocaleString("en-US")} on ${showDate(m.movementDate)}`,
        href: "/development-os/inventory/movements",
      });
    }
  } else if (role === "supervisor") {
    const openIncidents = safetyIncidents.filter(
      (i) => i.status === "open" || i.status === "under_investigation",
    );
    for (const i of openIncidents) {
      const tone: AttnTone =
        i.severity === "fatal" || i.severity === "severe"
          ? "urgent"
          : i.severity === "moderate"
            ? "warn"
            : "info";
      attentionItems.push({
        key: i.id,
        tone,
        icon: ShieldAlert,
        title: i.description,
        meta: [projectName(i.projectCode), `${i.severity} incident`, showDate(i.incidentDate)].filter(Boolean).join(" · "),
        href: "/development-os/safety",
      });
    }
    for (const rpt of recentSiteReports.slice(0, 3)) {
      attentionItems.push({
        key: rpt.id,
        tone: "info",
        icon: ClipboardList,
        title: rpt.summary ?? "Site report filed",
        meta: [projectName(rpt.projectCode), showDate(rpt.reportDate), rpt.reporterName, `${rpt.workersPresent} workers`].filter(Boolean).join(" · "),
        href: `/development-os/site-reports/${rpt.id}`,
      });
    }
  } else {
    // PM (default) + CFO — cost anomaly leads, then the risk register
    // mapped impact → urgent/warn/info, urgency-sorted like the mock.
    if (latestAnomaly) {
      attentionItems.push({
        key: "anomaly",
        tone: "info",
        icon: Calculator,
        title: latestAnomaly.title,
        meta: "Found by the cost assistant",
        href: "/development-os/ai-agents/qs-cost-analyst",
      });
    }

    for (const r of risks) {
      const tone: AttnTone =
        r.impact === "severe" || r.impact === "catastrophic"
          ? "urgent"
          : r.impact === "major"
            ? "warn"
            : "info";
      attentionItems.push({
        key: r.riskId,
        tone,
        icon: TriangleAlert,
        title: r.title,
        meta: [r.projectName, humanize(r.category), `${r.impact} impact`].filter(Boolean).join(" · "),
        href: "/development-os/risk-radar",
      });
    }
  }

  const figures: HomeFigure[] =
    role === "cfo"
      ? [
          { label: "Cash on hand", value: usdCompact(cfoKpis?.cashOnHandMinor), note: "Latest figures" },
          { label: "Owed to us", value: usdCompact(cfoKpis?.receivablesMinor), note: "Not yet received" },
          { label: "To pay", value: usdCompact(cfoKpis?.payablesNext30Minor), note: "In the next 30 days", tone: "warn" },
          { label: "Spent", value: usdCompact(cfoKpis?.spendMtdMinor), note: "This month" },
          { label: "Spent", value: usdCompact(cfoKpis?.forecastBurn30dMinor), note: "Over the last 30 days" },
        ]
      : role === "warehouse"
        ? [
            { label: "Orders on the way", value: count(warehouse?.pendingDeliveriesCount), note: "Ordered or partly delivered" },
            { label: "Running low", value: count(warehouse?.lowStockItemsCount), note: "Time to order more", tone: "warn" },
            { label: "Out of stock", value: count(warehouse?.zeroStockItemsCount), note: "Nothing left", tone: "danger" },
            { label: "Moved today", value: count(warehouse?.todayMovementsCount), note: "In and out" },
            { label: "Items", value: count(warehouse?.totalSkuCount), note: "In the catalogue" },
          ]
        : role === "supervisor"
          ? [
              { label: "Site reports", value: count(supervisorSnapshot?.siteReportsToday), note: "Filed today" },
              { label: "Incidents", value: count(supervisorSnapshot?.openSafetyIncidents), note: "Open", tone: "danger" },
              { label: "Quality issues", value: count(supervisorSnapshot?.openQaQcIssues), note: "Open", tone: "warn" },
              { label: "Work packages", value: count(kpis?.openWorkPackages), note: "Planned or in progress" },
            ]
          : [
              { label: "Projects", value: count(kpis?.activeProjects), note: `${kpis?.activeVillas ?? totalVillas} villas` },
              { label: "Work packages", value: count(kpis?.openWorkPackages), note: "Planned or in progress" },
              { label: "Risks", value: count(kpis?.openRisks), note: "Open", tone: "warn" },
              { label: "Site reports", value: count(kpis?.recentSiteReports), note: "In the last 14 days", tone: "ok" },
            ];

  const firstName = me?.fullName?.split(/\s+/)[0];
  const reports = [...siteActivity].reverse();
  const sites = [...new Set(reports.map((a) => a.projectCode))];
  const mostWorkers = Math.max(1, ...siteActivity.map((a) => a.workersPresent));

  return (
    <div className="role-home dev-home">
      <PortalHeading
        photo="project-aerial"
        title={firstName ? <>{baliGreeting()}, <em>{firstName}</em></> : baliGreeting()}
        lead={`${baliToday()}. ${attentionItems.length === 0 ? "Nothing needs you right now." : `${attentionItems.length} ${attentionItems.length === 1 ? "thing needs" : "things need"} you.`}`}
        actions={
          <>
            <nav className="seg" aria-label="Show the page for">
              {LANDING_ROLES.map((r) => (
                <Link key={r} href={r === "pm" ? "/development-os" : `/development-os?role=${r}`} aria-current={r === role ? "page" : undefined}>
                  {LANDING_ROLE_META[r].label}
                </Link>
              ))}
            </nav>
            <Link href="/development-os/projects/create" className="btn btn-primary">New project</Link>
          </>
        }
      >
        <div className="day-cards">
          {figures.map((f) => (
            <div key={f.label + f.note} className="day-card" data-money={role === "cfo" ? "" : undefined}>
              <span className="k">{f.label}</span>
              <span className="v">{f.value}</span>
              <span className="mix" aria-hidden><i data-tone={f.value === "0" || f.value === "—" ? undefined : f.tone} style={{ flex: 1 }} /></span>
              <span className="parts"><span className="part">{f.note}</span></span>
            </div>
          ))}
        </div>
      </PortalHeading>

      <div className="bento mt-4">
        <div className="b8">
          {projectCount === 0 ? (
            <section className="soft-card">
              <div className="soft-head"><div><h2>Projects</h2></div></div>
              <p className="soft-none">No projects yet. Create one and its progress shows here.</p>
            </section>
          ) : (
            <div className="villa-grid" aria-label="Projects">
              {projects.slice(0, 4).map((p) => {
                const at = progressById.get(p.projectId);
                return (
                  <Link
                    key={p.projectId}
                    href={`/development-os/workspace/project/${p.projectId}`}
                    className="villa-shot"
                    style={at?.photoUrl ? { backgroundImage: `url(${JSON.stringify(at.photoUrl)})` } : undefined}
                  >
                    {!at?.photoUrl && <Building2 className="none" width={54} height={54} strokeWidth={1} aria-hidden />}
                    {at && at.lateTasks > 0 && <span className="late">{at.lateTasks} late {at.lateTasks === 1 ? "task" : "tasks"}</span>}
                    <span className="glass">
                      <span className="line">
                        <b>{p.name}</b>
                        {at?.donePct != null && <b>{at.donePct}%</b>}
                      </span>
                      <i><u style={{ width: `${at?.donePct ?? 0}%` }} /></i>
                      <span className="line s">
                        <span>{at?.currentTask ?? (at?.donePct == null ? "No schedule yet" : "Nothing in progress")}</span>
                        {at?.finish && <span>until {showDate(at.finish)}</span>}
                      </span>
                      <span className="line s">
                        <span>{at?.location}</span>
                        <span>{p.villaCount} {p.villaCount === 1 ? "villa" : "villas"}</span>
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          )}
          {projectCount > 4 && <Link href="/development-os/projects" className="more">All {projectCount === 12 ? "projects" : `${projectCount} projects`}</Link>}
        </div>

        <section className="soft-card b4">
          <div className="soft-head">
            <div>
              <h2>Needs <em>you</em></h2>
              <p>{LANDING_ROLE_META[role].lens}</p>
            </div>
          </div>
          {attentionItems.length === 0 ? (
            <div className="soft-clear">
              <span className="tile" data-tone="ok" aria-hidden><Check width={18} height={18} /></span>
              <p>
                {role === "warehouse"
                  ? "No stock alerts and no orders on the way."
                  : role === "supervisor"
                    ? "No open incidents and no new site reports."
                    : "No open risks and no cost warnings."}
              </p>
            </div>
          ) : (
            <ul className="soft-list">
              {attentionItems.slice(0, 5).map((a) => (
                <li key={a.key}>
                  <Link href={a.href}>
                    <span className="tile" data-tone={TILE_TONE[a.tone]} aria-hidden><a.icon width={18} height={18} /></span>
                    <span className="t"><b>{a.title}</b><small>{a.meta}</small></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="soft-card b8 site">
          <div className="soft-head">
            <div>
              <h2>From the <em>sites</em></h2>
              <p>People at work and the latest reports</p>
            </div>
            <Link href="/development-os/site-reports">All reports</Link>
          </div>
          {siteActivity.length === 0 ? (
            <p className="soft-none">No site reports yet. The first one a supervisor files shows here.</p>
          ) : (
            <div className="site-in">
              <div className="crew">
                <p className="key" aria-hidden>
                  {sites.map((slug, i) => <span key={slug ?? "none"} data-site={i}>{projectName(slug) ?? "No project"}</span>)}
                </p>
                <div className="bars" role="img" aria-label={`People at work by report: ${reports.map((a) => `${projectName(a.projectCode) ?? "no project"}, ${showDate(a.occurredAt)}: ${a.workersPresent}`).join("; ")}`}>
                {reports.map((a, i) => (
                  <span key={i} data-site={sites.indexOf(a.projectCode)}>
                    <b>{a.workersPresent}</b>
                    <i style={{ height: `${Math.max(4, (a.workersPresent / mostWorkers) * 100)}%` }} />
                    <small>{new Date(`${a.occurredAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</small>
                  </span>
                ))}
                </div>
              </div>
              <ul className="soft-list">
                {siteActivity.slice(0, 4).map((a, i) => (
                  <li key={`${a.occurredAt}-${i}`}>
                    <DateTile iso={a.occurredAt} />
                    <span className="t">
                      <b>{a.summary}</b>
                      <small>{[projectName(a.projectCode), a.authorName].filter(Boolean).join(" · ")}</small>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="soft-card b4">
          <div className="soft-head">
            <div>
              <h2>Next <em>30 days</em></h2>
              <p>Work that starts or has to finish</p>
            </div>
            <Link href="/development-os/schedule">Schedule</Link>
          </div>
          {upcoming === null ? (
            <p role="alert" className="soft-none text-danger">The schedule could not be loaded. Reload the page.</p>
          ) : upcoming.length === 0 ? (
            <p className="soft-none">Nothing starts or finishes in the next 30 days.</p>
          ) : (
            <ul className="soft-list">
              {upcoming.map((t) => (
                <li key={t.taskId}>
                  <Link href={`/development-os/projects/${t.projectSlug}/schedule`}>
                    <DateTile iso={t.date} tone={t.event === "late" ? "danger" : undefined} />
                    <span className="t">
                      <b>{t.name}</b>
                      <small>{t.event === "late" ? "Should be finished" : t.event === "due" ? "Has to finish" : "Starts"} · {t.projectName}</small>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="assist-card b4">
          <span className="tile" aria-hidden><Sparkles width={18} height={18} /></span>
          <h2>Cost <em>assistant</em></h2>
          {latestAnomaly ? (
            <>
              <p><b>{latestAnomaly.title}</b></p>
              <p>{latestAnomaly.summary}</p>
              <div className="foot">
                <small>{showMoment(latestAnomaly.createdAt)}</small>
                <Link href="/development-os/ai-agents/qs-cost-analyst">See the check</Link>
              </div>
            </>
          ) : (
            <>
              <p>No checks yet. It writes here the first time a cost goes beyond its estimate.</p>
              <div className="foot"><Link href="/development-os/ai-agents">Set it up</Link></div>
            </>
          )}
        </section>

        <div className="b4"><RecentDigestsTile basePath="/development-os/agent-digests" /></div>

        <section className="soft-card b4">
          <div className="soft-head">
            <div>
              <h2>Team</h2>
              <p>{team.length} {team.length === 1 ? "person" : "people"}</p>
            </div>
            <Link href="/development-os/workspace/role">Role views</Link>
          </div>
          {team.length === 0 ? (
            <p className="soft-none">Nobody here yet. People you invite show here.</p>
          ) : (
            <ul className="soft-list">
              {team.slice(0, 4).map((p) => (
                <li key={p.userId}>
                  <span className="tile round" aria-hidden>{p.initials}</span>
                  <span className="t">
                    <b>{p.fullName}</b>
                    <small>{p.primaryRole ? (ROLE_DISPLAY[p.primaryRole] ?? humanize(p.primaryRole)) : p.email}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {team.length > 4 && <p className="soft-none mt-2">and {team.length - 4} more</p>}
        </section>
      </div>
    </div>
  );
}
