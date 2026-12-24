import { humanize } from "@/lib/display";
import Link from "next/link";
import { TableEmpty } from "@/components/ui/table-empty";
import { Kpi } from "@/components/dashboard/primitives";
import { Badge } from "@/components/ui/badge";
import {
  getJourneyHubStats,
  listGuestJourneyRules,
} from "@/features/guest-journey/services";
import {
  RunDueJourneyButton,
  RunReviewRequestsButton,
} from "@/components/guest-journey/journey-buttons";

export const metadata = { title: "Guest journey" };
export const dynamic = "force-dynamic";

const STAGE_TONE: Record<string, "info" | "gold" | "success" | "neutral"> = {
  pre_arrival: "info",
  arrival_day: "info",
  in_stay: "gold",
  pre_checkout: "neutral",
  checkout_day: "neutral",
  post_stay: "success",
};

export default async function GuestJourneyHub() {
  const [stats, rules] = await Promise.all([
    getJourneyHubStats(),
    // Automations have their own list on the Rules page.
    listGuestJourneyRules({ limit: 50 }).then((all) => all.filter((r) => r.actionType === "suggestion")),
  ]);

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">Dashboard</Link> / <span>Guest journey</span>
          </div>
          <h1>Guest journey automation</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            From booking to review, on rails. Trigger-based rules fire across
            pre-arrival → in-stay → checkout → post-stay. Each rule auditable,
            each run replayable.
          </p>
        </div>
        <div className="actions">
          <Link href="/dashboard/guest-journey/runs" className="btn btn-secondary btn-sm">
            Run log
          </Link>
          <Link href="/dashboard/guest-journey/rules" className="btn btn-accent btn-sm">
            Rules
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-[18px]">
        <Kpi label="Active rules" value={String(stats.activeRules)} sub={`${stats.pausedRules} paused`} />
        <Kpi
          label="Pending runs"
          value={String(stats.pendingRuns)}
          sub="scheduled"
          tone={stats.pendingRuns > 0 ? "accent" : undefined}
        />
        <Kpi
          label="Failed runs"
          value={String(stats.failedRuns)}
          sub={stats.failedRuns > 0 ? "need attention" : "all clean"}
          tone={stats.failedRuns > 0 ? "accent" : undefined}
        />
        <Kpi label="Suggestions" value={String(stats.activeSuggestions)} sub="guest CTAs" tone="gold" />
        <Kpi
          label="Review requests"
          value={String(stats.pendingReviewRequests)}
          sub="pending"
        />
      </div>

      {/* Operate */}
      <div className="rounded-md border border-line-soft bg-surface px-4 py-3 flex items-center gap-3 flex-wrap text-xs">
        <span className="text-ink-tertiary">
          Run now (both also run by themselves)
        </span>
        <div className="flex items-center gap-2 ml-auto">
          <RunDueJourneyButton />
          <RunReviewRequestsButton />
        </div>
      </div>

      {/* Rules */}
      <h2 className="display text-[22px] font-normal mt-6 mb-3.5">Rule library</h2>
      <div className="card p-0 overflow-hidden mb-[18px]">
        <table className="data">
          <thead>
            <tr>
              <th scope="col">Rule</th>
              <th scope="col">Stage</th>
              <th scope="col">Trigger</th>
              <th scope="col">Channel</th>
              <th scope="col">Priority</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rules.length === 0 ? (
              <TableEmpty colSpan={6}>No journey rules yet.</TableEmpty>
            ) : (
              rules.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>
                    <Badge tone={STAGE_TONE[r.journeyStage] ?? "neutral"}>
                      {r.journeyStage.replace(/_/g, " ")}
                    </Badge>
                  </td>
                  <td className="mono text-[11px] text-ink-3">
                    {r.triggerAnchor}
                    {r.offsetMinutes ? ` ${r.offsetMinutes > 0 ? "+" : ""}${r.offsetMinutes}m` : ""}
                  </td>
                  <td className="text-[12px] text-ink-3">{humanize(r.channel)}</td>
                  <td className="text-[12px] text-ink-3">{humanize(r.priority)}</td>
                  <td>
                    <Badge tone={r.status === "active" ? "success" : "neutral"}>
                      {humanize(r.status)}
                    </Badge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Surfaces */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-2">
        {[
          { href: "/dashboard/guest-journey/rules", title: "Rules", detail: "Configure / pause / archive" },
          { href: "/dashboard/guest-journey/runs", title: "Run log", detail: "Per-(booking, rule) history" },
          { href: "/dashboard/guest-journey/suggestions", title: "Suggestions", detail: "Suggestions shown to guests" },
          { href: "/dashboard/guest-journey/reviews", title: "Review requests", detail: "Post-stay by channel" },
        ].map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="card p-4 block hover:border-line-strong transition-colors"
          >
            <div className="text-ink font-medium text-[14px]">{c.title}</div>
            <div className="text-[12px] text-ink-3 mt-1">{c.detail}</div>
          </Link>
        ))}
      </div>

      <p className="text-[11px] text-ink-4 mt-4 max-w-[720px]">
        Privacy contract: owners <Badge tone="neutral">never</Badge> see guest details. What owners see is rebuilt every night with guest names masked and no contacts or lock codes.
      </p>
    </>
  );
}
