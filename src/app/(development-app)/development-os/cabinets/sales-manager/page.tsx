import { humanize } from "@/lib/display";
import { GlassStat } from "@/components/layout/portal-page-header";
import { StaffHero } from "@/components/dashboard/staff-hero";
import type { Metadata } from "next";
import Link from "next/link";
import {
} from "lucide-react";
import {
  DashboardKpi,
  NoItemsYet,
} from "@/components/ui/primitives";
import {
  HatchedBarChart,
  LeadFunnelChart,
  type FunnelStage,
  type HatchedBarDatum,
  type KpiItem,
} from "@/components/award";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { loadSalesCabinet } from "@/lib/development/server/cabinets/sales-cabinet-queries";
import {
  loadMarketingAssistantDrafts,
  type MarketingAssistantDraft,
} from "@/lib/development/server/ai/marketing-assistant-queries";
import { safeQuery } from "@/lib/development/safe-query";
import {
  EMPTY_SALES_PORTFOLIO,
  loadSalesPortfolio,
} from "@/lib/development/server/cabinets/sales-portfolio-queries";
import { SalesPortfolioHero } from "@/components/development/sales/sales-portfolio-hero";
import { redirect } from "next/navigation";
import { gateCabinetForCurrentOrg } from "@/lib/billing/cabinet-gating";
import { APP_TIME_ZONE } from "@/lib/timezone";

/**
 * Mega-Sprint / Phase 2 — Sales Manager cabinet on Sprint-4 gold
 * standard. Replaces the Stage-10.5.A.3.1 CabinetGreetingBlock +
 * PageHeaderHero stack with <HeroGreetingAI>, swaps the headline KPI
 * grid for <KpiRowMixed>, adds a "Today's pulse" row
 * (HatchedBarChart of 7-day conversation cadence + the manager's
 * weekly snapshot card), and surfaces the new <LeadFunnelChart>
 * primitive as the pipeline visual. AI insight card points operators
 * at the marketing-assistant agent for draft follow-ups.
 */

export const metadata: Metadata = { title: "Sales manager · Cabinet" };
export const dynamic = "force-dynamic";

const FUNNEL_ORDER: Array<{ status: string; label: string }> = [
  { status: "new", label: "New leads" },
  { status: "qualified", label: "Qualified" },
  { status: "hot", label: "Hot" },
  { status: "reservation", label: "Reservation" },
  { status: "contract", label: "Contract" },
];

function conversationsLast7Days(
  rows: Array<{ isoDate: string; count: number }>,
  today: Date,
): HatchedBarDatum[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.isoDate, r.count);
  const out: HatchedBarDatum[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const n = counts.get(iso) ?? 0;
    out.push({
      label: d.toLocaleDateString("en-US", { timeZone: APP_TIME_ZONE, weekday: "narrow" }),
      value: Math.max(n, 1),
      status: n > 0 ? "active" : "inactive",
      caption: n > 0 ? String(n) : undefined,
    });
  }
  return out;
}

function buildFunnelStages(
  rows: Array<{ lifecycleStatus: string; count: number }>,
): FunnelStage[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    counts.set(r.lifecycleStatus.toLowerCase(), r.count);
  }
  return FUNNEL_ORDER.map((s) => ({
    label: s.label,
    count: counts.get(s.status) ?? 0,
  }));
}

export default async function SalesManagerCabinetPage() {
  const __gateRedirect = await gateCabinetForCurrentOrg("sales-manager");
  if (__gateRedirect) redirect(__gateRedirect);

  const me = await getCurrentAppUser();

  if (!me) {
    return (
      <DevelopmentShell>
        <div className="flex flex-col gap-8">
          <StaffHero lead="Sign in to see your work." />
        </div>
      </DevelopmentShell>
    );
  }

  let data = await safeQuery("salesCabinet", loadSalesCabinet(me.id), {
    hotLeadsCount: 0,
    activeConversationsCount: 0,
    reservationsThisMonth: 0,
    contractsThisMonth: 0,
    followupsOverdueCount: 0,
    managerWeeklySnapshot: null,
    topHotLeads: [],
    funnelByLifecycle: [],
    conversationsLast7Days: [],
  });

  // QA-FIXES-1 P5 — fallback to org-wide aggregates when the current user
  // has no assigned leads. Without this, super_admins (operators) clicking
  // into the Sales Manager cabinet see all-zeros for DEMO data, which is
  // technically correct (they're not the assigned manager on any lead) but
  // visually reads as "the cabinet is empty". The fallback shows the actual
  // org-wide pipeline.
  const userHasAssignments =
    data.hotLeadsCount +
      data.activeConversationsCount +
      data.reservationsThisMonth +
      data.contractsThisMonth +
      data.followupsOverdueCount +
      data.topHotLeads.length >
    0;
  const showingOrgWide = !userHasAssignments;
  if (!userHasAssignments) {
    data = await safeQuery("salesCabinet:orgWide", loadSalesCabinet(null), data);
  }

  // Sprint MD-3.B — Load the 3 most-recent marketing-assistant
  // drafts for the inline AI grid that replaces the Phase-2
  // placeholder.
  const drafts = await safeQuery(
    "salesMarketingAssistant",
    loadMarketingAssistantDrafts({ managerId: me.id, limit: 3 }),
    [] as MarketingAssistantDraft[],
  );

  const now = new Date();
  const overdueStatus =
    data.followupsOverdueCount === 0
      ? "good"
      : data.followupsOverdueCount > 5
        ? "bad"
        : "warn";

  const kpis: KpiItem[] = [
    {
      label: "Hot leads",
      value: String(data.hotLeadsCount),
      delta:
        data.hotLeadsCount === 0
          ? "Pipeline is quiet"
          : `${data.hotLeadsCount} need a reply`,
      href: "/development-os/sales?lifecycle=hot&assigned=me",
    },
    {
      label: "Reservations (MTD)",
      value: String(data.reservationsThisMonth),
      delta:
        data.reservationsThisMonth === 0
          ? "None this month"
          : `${data.reservationsThisMonth} this month`,
      href: "/development-os/sales?lifecycle=reservation",
    },
    {
      label: "Contracts (MTD)",
      value: String(data.contractsThisMonth),
      delta:
        data.contractsThisMonth === 0
          ? "Close one this month"
          : `${data.contractsThisMonth} closed`,
      href: "/development-os/sales?lifecycle=contract",
    },
    {
      label: "Overdue follow-ups",
      value: String(data.followupsOverdueCount),
      delta:
        data.followupsOverdueCount === 0
          ? "All caught up"
          : "Stale 5+ days",
      href: "/development-os/marketing/conversations?stale=true",
    },
  ];

  const funnelStages = buildFunnelStages(data.funnelByLifecycle);
  const portfolio = await safeQuery("salesPortfolio", loadSalesPortfolio(), EMPTY_SALES_PORTFOLIO);
  const currentMonthIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
  }).format(new Date());
  const dailyConversations = conversationsLast7Days(
    data.conversationsLast7Days,
    now,
  );

  return (
    <DevelopmentShell>
      <div className="flex flex-col gap-8 md:gap-10">
        <StaffHero
          photo="villa-hillside"
          lead="Leads, conversations and reservations."
          actions={[
            { href: "/development-os/sales/new", label: "Add a lead" },
            { href: "/development-os/marketing/conversations?stale=true", label: "Answer waiting buyers" },
            { href: "/development-os/ai-agents/marketing-assistant", label: "Draft a follow-up" },
          ]}
        >
          {kpis.map((k) => (
            <Link key={k.label} href={k.href ?? "#"}>
              <GlassStat label={k.label} value={k.value} sub={k.delta} />
            </Link>
          ))}
        </StaffHero>

        {showingOrgWide && (
          <p className="m-0 text-[15px] text-ink-secondary">
            No leads are assigned to you yet, so you see the whole sales pipeline. A director can
            assign leads to you.
          </p>
        )}

        <SalesPortfolioHero data={portfolio} currentMonthIso={currentMonthIso} />

        <div>
          <h2 className="card-h">Conversation cadence</h2>
          <p className="text-[13px] text-ink-3 mt-2">
            Reply activity across your assigned threads over the last 7 days,
            alongside this week&rsquo;s manager-performance snapshot.
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-4 md:gap-5">
            <div className="rounded-3xl border border-line-soft bg-surface shadow-soft-card p-5 md:p-6 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-tertiary font-medium">
                  Last 7 days
                </span>
                <span className="text-xs text-ink-tertiary tabular-nums">
                  {data.activeConversationsCount} active threads
                </span>
              </div>
              <HatchedBarChart
                data={dailyConversations}
                tone="emerald"
                height={200}
              />
            </div>
            <div className="rounded-3xl border border-line-soft bg-surface shadow-soft-card p-5 md:p-6 flex flex-col gap-4">
              <div>
                <span className="text-[11px] text-ink-tertiary font-medium">
                  Weekly snapshot
                </span>
                <h3 className="text-display text-[18px] md:text-[20px] leading-tight font-medium text-ink mt-1">
                  Manager performance
                </h3>
              </div>
              {data.managerWeeklySnapshot ? (
                <div className="grid grid-cols-1 gap-3">
                  <DashboardKpi
                    label="Lead → reservation"
                    value={`${data.managerWeeklySnapshot.leadToReservationRate ?? "—"}`}
                    unit="%"
                    status="neutral"
                  />
                  <DashboardKpi
                    label="Avg response"
                    value={
                      data.managerWeeklySnapshot.averageResponseTimeMinutes ??
                      "—"
                    }
                    unit="min"
                    status="neutral"
                  />
                  <DashboardKpi
                    label="AI quality"
                    value={data.managerWeeklySnapshot.aiQualityScore ?? "—"}
                    status={
                      data.managerWeeklySnapshot.aiQualityScore !== null &&
                      Number(data.managerWeeklySnapshot.aiQualityScore) >= 80
                        ? "good"
                        : "neutral"
                    }
                  />
                </div>
              ) : (
                <p className="text-sm text-ink-secondary">
                  The first weekly summary comes out on Monday.
                </p>
              )}
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h2 className="card-h">Lead funnel</h2>
            <Link
              href="/development-os/sales?assigned=me"
              className="text-xs text-ink-tertiary hover:underline"
            >
              All my leads</Link>
          </div>
          <p className="text-[13px] text-ink-3 mt-2">
            Counts by lifecycle stage across leads assigned to you. Conversion-%
            chips between stages reflect the previous-stage carry-through.
          </p>
          <LeadFunnelChart stages={funnelStages} height={300} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <div>
              <h2 className="card-h">Top hot leads</h2>
              <p className="text-[13px] text-ink-3 mt-2">
                Your five most-recent hot or qualified leads.
              </p>
              {data.topHotLeads.length === 0 ? (
                <NoItemsYet
                  entityLabel="hot leads"
                  description="All quiet on the pipeline front. New leads will appear here as they arrive."
                />
              ) : (
                <ul className="rounded-md border border-line-soft bg-surface divide-y divide-line-soft">
                  {data.topHotLeads.map((l) => (
                    <li key={l.id}>
                      <Link
                        // `leads` rows (marketing lead ids), not contact_roles — link by lead
                        // code to the lead page; /sales/[id] expects a contact_role id (was 404).
                        href={`/development-os/marketing/leads/${encodeURIComponent(l.leadCode)}`}
                        className="flex items-center justify-between px-4 py-3 hover:bg-surface-hover"
                      >
                        <span className="font-mono text-xs text-ink">
                          {l.leadCode}
                        </span>
                        <HandoffBadge
                          tone={
                            l.lifecycleStatus === "hot" ? "warn" : "soft"
                          }
                        >
                          {humanize(l.lifecycleStatus)}
                        </HandoffBadge>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <aside>
            <div>
              <h2 className="card-h">Follow-up status</h2>
              <p className="text-[13px] text-ink-3 mt-2">
                Threads with no reply for 5+ days.
              </p>
              <Card padding="default">
                <DashboardKpi
                  label="Overdue follow-ups"
                  value={String(data.followupsOverdueCount)}
                  status={overdueStatus}
                  drillHref="/development-os/marketing/conversations?stale=true"
                  hint="No reply for 5+ days"
                />
              </Card>
            </div>
          </aside>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h2 className="card-h">Marketing assistant</h2>
            <Link
              href="/development-os/ai-agents/marketing-assistant"
              className="text-xs text-ink-tertiary hover:underline"
            >
              Open agent</Link>
          </div>
          <p className="text-[13px] text-ink-3 mt-2">
            Draft polite follow-ups, qualify replies, and prep contract
            handoffs.
          </p>
          {drafts.length === 0 ? (
            <Link
              href="/development-os/ai-agents/marketing-assistant"
              className="rounded-3xl border border-line-soft bg-gradient-ink-deep text-ink-inverse shadow-soft-card p-6 md:p-7 flex flex-col gap-3 hover:opacity-95 transition-opacity"
            >
              <span className="text-[10px]  opacity-70">
                No drafts yet
              </span>
              <p className="text-sm leading-relaxed opacity-90">
                The marketing-assistant agent drafts personalised follow-up
                messages for overdue threads and suggests next-step
                qualifying questions. Trigger a run to populate this grid.
              </p>
              <span className="self-start">
                <HandoffBadge tone="soft">Generate draft →</HandoffBadge>
              </span>
            </Link>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-5">
              {drafts.map((d) => (
                <Link
                  key={d.id}
                  href={`/development-os/ai-agents/marketing-assistant/outputs/${d.outputCode}`}
                  className="rounded-3xl border border-line-soft bg-gradient-ink-deep text-ink-inverse shadow-soft-card p-6 md:p-7 flex flex-col gap-3 hover:opacity-95 transition-opacity"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px]  opacity-70">
                      {humanize(d.channel)}
                      {" · "}
                      {new Date(d.createdAt).toLocaleDateString("en-US", { timeZone: APP_TIME_ZONE,
                        day: "numeric",
                        month: "short",
                      })}
                    </span>
                    <span className="text-[10px]">
                      <HandoffBadge tone="soft">
                        {d.status === "awaiting_review"
                          ? "Draft"
                          : d.status === "approved"
                            ? "Approved"
                            : d.status === "executed"
                              ? "Published"
                              : humanize(d.status)}
                      </HandoffBadge>
                    </span>
                  </div>
                  <p className="text-sm font-medium leading-snug line-clamp-2">
                    {d.headline}
                  </p>
                  <p className="text-xs opacity-90 leading-relaxed line-clamp-3">
                    {d.snippet}
                  </p>
                  <span className="mt-auto inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.12em] opacity-80">
                    Open draft
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </DevelopmentShell>
  );
}
