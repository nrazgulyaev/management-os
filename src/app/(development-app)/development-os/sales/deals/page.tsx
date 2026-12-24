import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { ClosedDaysEditor } from "@/components/development/sales/closed-days-editor";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { listDeals } from "@/lib/development/server/sales/deal-room";
import { DEAL_STAGE_LABEL, describeCountdown } from "@/lib/development/sales/deal-room-pure";
import { formatDate, formatUSD } from "@/lib/utils";

/**
 * Deals (Dev OS sales): every live sale with where it stands in the Deal Room
 * checklist (reservation → agreement → instalments → AJB → handover), its
 * next key date in Indonesian business days, overdue steps first.
 */
export const metadata: Metadata = { title: "Deals · Development OS" };
export const dynamic = "force-dynamic";

export default async function DealsPage({ searchParams }: { searchParams: Promise<{ closed?: string }> }) {
  const sp = await searchParams;
  const includeClosed = sp.closed === "1";
  const orgId = await requireOrgId();
  const { deals, today, closedDays } = await safeQuery(
    "deal-room.list",
    listDeals(orgId, { includeClosed }),
    { deals: [], today: "", closedDays: [] },
  );
  const overdue = deals.filter((d) => d.room.overdueCount > 0).length;
  const dueSoon = deals.filter((d) => {
    const k = d.room.keyDates[0];
    return k && !k.overdue && k.bizDaysLeft <= 5;
  }).length;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/sales">Sales</Link> /{" "}
            <span>Deals</span>
          </div>
          <h1>Deals</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Every sale from reservation to handover. Signatures, instalments and the deed tick themselves from
            the contract; the rest is your team&apos;s checklist. Countdowns are in Indonesian business days.
          </p>
        </div>
        <div className="actions">
          <Link
            href={includeClosed ? "/development-os/sales/deals" : "/development-os/sales/deals?closed=1"}
            className="text-[12px] px-2.5 py-1 rounded-full border border-line-soft text-ink-2 hover:border-ink"
          >
            {includeClosed ? "Hide completed" : "Show completed"}
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5 max-w-[560px]">
        <div className="card px-4 py-3">
          <div className="label">Live deals</div>
          <div className="font-mono text-[20px] text-ink mt-1 tabular-nums">{deals.length}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="label">Overdue</div>
          <div className={`font-mono text-[20px] mt-1 tabular-nums ${overdue ? "text-danger" : "text-ink"}`}>{overdue}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="label">Due ≤ 5 days</div>
          <div className="font-mono text-[20px] text-ink mt-1 tabular-nums">{dueSoon}</div>
        </div>
      </div>

      {deals.length === 0 ? (
        <EmptyState
          title="No live deals"
          description="Deals appear here once a reservation is converted into a contract."
        />
      ) : (
        <div className="card overflow-hidden mb-8">
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Buyer · unit</th>
                  <th>Stage</th>
                  <th>Progress</th>
                  <th>Next date</th>
                  <th className="num">Value</th>
                </tr>
              </thead>
              <tbody>
                {deals.map((d) => {
                  const next = d.room.keyDates[0];
                  const pct = d.room.total ? Math.round((d.room.done / d.room.total) * 100) : 0;
                  return (
                    <tr key={d.id}>
                      <td className="row-title">
                        <Link href={`/development-os/contracts/${d.id}#deal-room`} className="hover:underline underline-offset-2">
                          {d.buyer}
                        </Link>
                        <span className="block text-[11px] text-ink-3 font-normal">
                          {d.unit} · {d.projectName}
                        </span>
                      </td>
                      <td>
                        {d.room.current === "closed" ? (
                          <HandoffBadge tone="ok">Closed</HandoffBadge>
                        ) : (
                          <span className="text-[13px] text-ink">{DEAL_STAGE_LABEL[d.room.current]}</span>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-2 min-w-[120px]">
                          <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden" aria-hidden>
                            <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="font-mono text-[11px] text-ink-3 tabular-nums">
                            {d.room.done}/{d.room.total}
                          </span>
                        </div>
                      </td>
                      <td>
                        {next ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[12px] text-ink truncate max-w-[240px]">{next.label}</span>
                            <span className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-ink-3">{formatDate(next.date, "short")}</span>
                              <HandoffBadge tone={next.overdue ? "danger" : next.bizDaysLeft <= 3 ? "warn" : "soft"}>
                                {describeCountdown(next.date, today, next.bizDaysLeft)}
                              </HandoffBadge>
                            </span>
                            {d.room.overdueCount > 1 ? (
                              <span className="text-[11px] text-danger">{d.room.overdueCount} steps overdue</span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[12px] text-ink-3">—</span>
                        )}
                      </td>
                      <td className="num">{formatUSD(d.totalUsdMinor / 100)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ClosedDaysEditor days={closedDays} />
    </DevelopmentShell>
  );
}
