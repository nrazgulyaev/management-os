/**
 * W7 — tenant "Plan & usage": every plan limit used / allowed with bars,
 * plus the features included in the plan. Strictly the caller's own org.
 */

import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { requireOrgId } from "@/features/auth/require-org";
import { getOrgUsageSummary } from "@/lib/billing/entitlements";
import {
  LIMIT_LABELS,
  UPGRADE_PATH,
  usageLevel,
  usagePercent,
} from "@/lib/billing/entitlements-pure";

export const metadata: Metadata = { title: "Plan & usage · Billing" };
export const dynamic = "force-dynamic";

const BAR: Record<string, string> = {
  ok: "bg-ok",
  warn: "bg-warning",
  full: "bg-danger",
  over: "bg-danger",
};

export default async function PlanUsagePage() {
  const orgId = await requireOrgId();
  const summary = await getOrgUsageSummary(orgId).catch(() => null);

  return (
    <div className="flex flex-col gap-10">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/settings">Billing</Link> / <span>Plan &amp; usage</span>
          </div>
          <h1>Plan &amp; usage</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            What your plan includes and how much of each limit you have used.
          </p>
        </div>
        <div className="right">
          <Link href={UPGRADE_PATH} className="btn btn-secondary btn-sm">
            Change plan
          </Link>
        </div>
      </div>

      {!summary ? (
        <Card padding="default">
          <p className="m-0 text-sm text-ink-3">
            Usage could not be loaded right now. Nothing is blocked — try again shortly.
          </p>
        </Card>
      ) : !summary.plan.hasSubscription ? (
        <Card padding="default">
          <p className="m-0 text-sm text-ink-3">
            This workspace has no subscription record yet, so no plan limits apply.
          </p>
        </Card>
      ) : (
        <>
          <Card padding="default" className="flex flex-col gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <h3 className="text-lg font-medium m-0">{summary.plan.planName}</h3>
              {summary.plan.status && (
                <HandoffBadge tone="info">{humanize(summary.plan.status)}</HandoffBadge>
              )}
              {summary.exempt && (
                <HandoffBadge tone="gold">Complimentary — no limits apply</HandoffBadge>
              )}
            </div>
            <p className="m-0 text-[12px] text-ink-3">
              {summary.exempt
                ? "This workspace is on a complimentary / internal plan, so limits are not applied."
                : summary.mode === "enforce"
                  ? "Limits are enforced: creating more than your plan allows is refused until you upgrade."
                  : summary.mode === "observe"
                    ? "Limits are shown for information. Nothing is blocked yet."
                    : "Plan limits are not being applied."}
            </p>
          </Card>

          <div>
            <h2 className="section-title">Limits</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {summary.usage.map((u) => {
                const lbl = LIMIT_LABELS[u.code];
                const capped = u.defined && u.limit !== null;
                const level = capped ? usageLevel(u.current, u.limit) : "ok";
                const pct = capped ? (usagePercent(u.current, u.limit) ?? 0) : 0;
                return (
                  <Card key={u.code} padding="default" className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-medium">{lbl.noun}</span>
                      <span className="num text-sm tabular-nums">
                        {u.current.toString()} /{" "}
                        {capped ? u.limit!.toString() : "Unlimited"}
                      </span>
                    </div>
                    {capped ? (
                      <div
                        className="h-2 rounded bg-line-soft overflow-hidden"
                        role="progressbar"
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div className={`h-full ${BAR[level]}`} style={{ width: `${pct}%` }} />
                      </div>
                    ) : (
                      <div className="text-[12px] text-ink-3">No cap on your plan.</div>
                    )}
                    {level === "over" || level === "full" ? (
                      <div className="text-[12px] text-danger">
                        {level === "over"
                          ? "Over your plan limit."
                          : "At your plan limit."}{" "}
                        <Link href={UPGRADE_PATH} className="underline">
                          Upgrade
                        </Link>
                      </div>
                    ) : level === "warn" ? (
                      <div className="text-[12px] text-ink-3">Over 80% used.</div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
            <p className="text-[12px] text-ink-3 mt-3 max-w-[680px]">
              AI usage is metered separately — see AI agents in Settings.
            </p>
          </div>

          <div>
            <h2 className="section-title">Included in your plan</h2>
            <Card padding="default">
              {summary.plan.features.length === 0 ? (
                <p className="m-0 text-sm text-ink-3">No feature list is defined for this plan.</p>
              ) : (
                <ul className="m-0 p-0 list-none grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                  {summary.plan.features.map((f) => (
                    <li key={f.flagCode} className="flex items-center gap-2">
                      <span className="text-ok">✓</span>
                      <span>{f.displayName}</span>
                      <span className="text-[11px] text-ink-3">{humanize(f.category)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
