import { humanize, showDate } from "@/lib/display";
import { Card } from "@/components/dashboard/primitives";
import type { InvestorBrief } from "@/lib/development/server/investor-updates/updates";
import { usd } from "@/lib/development/investor-updates/update-pure";
import { formatDate } from "@/lib/utils";

/** Pre-call brief: everything is read from the investor's real records. */
export function InvestorBriefCard({ brief }: { brief: InvestorBrief }) {
  const t = brief.totals;
  return (
    <div>
      <h2 className="section-title">Pre-call brief</h2>
      <Card padding="default">
        <div className="text-[13px]">
          <div className="mb-1 text-[11px] uppercase tracking-wide text-ink-tertiary">Suggested talking points</div>
          {brief.talkingPoints.length === 0 ? (
            <p className="text-ink-3">Nothing needs attention: no overdue or upcoming calls, open requests or recent distributions were found.</p>
          ) : (
            <ol className="list-decimal space-y-1 pl-5 text-ink-2">
              {brief.talkingPoints.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line-soft pt-4 text-[13px] lg:grid-cols-4">
          <Stat label="Committed" value={usd(t.committedMinor)} />
          <Stat label="Paid in (called, received)" value={usd(t.calledMinor)} />
          <Stat label="Distributions received" value={usd(t.distributedMinor)} />
          <Stat label="Calls outstanding" value={`${brief.outstandingCalls.length} (${usd(brief.outstandingCalls.reduce((s, c) => s + c.amountMinor, 0))})`} />
        </div>

        <div className="mt-4 grid gap-4 border-t border-line-soft pt-4 text-[13px] lg:grid-cols-2">
          <Section title="Commitments by project">
            {brief.commitments.length === 0 ? <Empty>No commitments.</Empty> : (
              <ul className="space-y-1">
                {brief.commitments.map((c) => (
                  <li key={c.code} className="flex justify-between gap-2">
                    <span>{c.projectName ?? "Multi-project"} <span className="text-ink-3">({c.code})</span></span>
                    <span className="text-ink-2">{usd(c.calledMinor)} of {usd(c.committedMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Outstanding capital calls">
            {brief.outstandingCalls.length === 0 ? <Empty>None.</Empty> : (
              <ul className="space-y-1">
                {brief.outstandingCalls.map((c, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>#{c.drawdownNumber} {c.projectName ?? c.commitmentCode} — due {showDate(c.dueDate)}</span>
                    <span className={c.daysOverdue > 0 ? "text-danger" : "text-ink-2"}>
                      {usd(c.amountMinor)}{c.daysOverdue > 0 ? ` · ${c.daysOverdue}d overdue` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Recent distributions">
            {brief.recentDistributions.length === 0 ? <Empty>None received yet.</Empty> : (
              <ul className="space-y-1">
                {brief.recentDistributions.map((d, i) => (
                  <li key={i} className="flex justify-between gap-2"><span>{d.projectName ?? "Company-level"} — {showDate(d.date)}</span><span className="text-ink-2">{usd(d.amountMinor)}</span></li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Open portal requests">
            {brief.openRequests.length === 0 ? <Empty>None.</Empty> : (
              <ul className="space-y-1">
                {brief.openRequests.map((r) => (
                  <li key={r.code} className="flex justify-between gap-2"><span>{r.code} · {humanize(r.type)}</span><span className="text-ink-3">{r.status.replace(/_/g, " ")} · {formatDate(r.submittedAt, "short")}</span></li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Last communications">
            {brief.lastComms.length === 0 ? <Empty>{brief.commsNote ?? "None logged."}</Empty> : (
              <ul className="space-y-1">
                {brief.lastComms.map((c, i) => (
                  <li key={i} className="flex justify-between gap-2"><span>{humanize(c.type)}{c.direction ? ` (${c.direction})` : ""}{c.subject ? ` — ${c.subject}` : ""}</span><span className="text-ink-3">{formatDate(c.at, "short")}</span></li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Upcoming dates (next 60 days)">
            {brief.upcoming.length === 0 ? <Empty>Nothing scheduled.</Empty> : (
              <ul className="space-y-1">
                {brief.upcoming.map((u, i) => (
                  <li key={i} className="flex justify-between gap-2"><span>{u.label}</span><span className="text-ink-3">{showDate(u.date)}</span></li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">{label}</div>
      <div className="text-ink">{value}</div>
    </div>
  );
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] uppercase tracking-wide text-ink-tertiary">{title}</div>
      {children}
    </div>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-ink-3">{children}</p>;
}
