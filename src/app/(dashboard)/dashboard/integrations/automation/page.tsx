import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { RunAutomationForRecentButton, SeedDefaultRulesButton } from "@/components/integrations/automation-actions";
import { moment } from "@/components/integrations/calendar-link-rows";
import { RUN, reasonOf, ruleTime } from "@/components/integrations/words";
import { requireOrgId } from "@/features/auth/require-org";
import { ruleAnchor } from "@/features/booking-automation/due";
import { listBookingAutomationRules, listBookingAutomationRuns } from "@/features/booking-automation/services";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { humanize } from "@/lib/display";

export const metadata = { title: "Tasks made from bookings" };
export const dynamic = "force-dynamic";

/** "Checkout cleaning · {{villa}} · {{checkout_date}}": the parts that change are told in words. */
const nameOfTask = (t: string) => t.replace(/\{\{?\s*villa\s*\}?\}/g, "villa").replace(/\{\{?\s*(checkout|checkin)_date\s*\}?\}/g, "date").replace(/\{\{?\s*booking_code\s*\}?\}/g, "booking").replace(/\s[·—]\s/g, ", ");

export default async function AutomationPage() {
  const tools = await safeQuery("integrations.automation.tools", getWorkTools(await requireOrgId()), NO_TOOLS);
  const [rules, runs] = await Promise.all([listBookingAutomationRules(), listBookingAutomationRuns()]);
  const on = rules.filter((r) => r.status === "active").length;
  const failed = runs.filter((r) => r.runStatus === "failed").length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/integrations", label: "Calendar links" }}
        title="Tasks made from bookings"
        lead="When a booking comes, the system makes the cleaning and the check before arrival by itself."
        actions={
          <>
            {tools.automations && (
              <Link href="/dashboard/guest-journey/rules" className="btn btn-ghost">
                All automations
              </Link>
            )}
            {rules.length > 0 && <RunAutomationForRecentButton />}
          </>
        }
      />
      <DbStatusNotice />
      {rules.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="No rules yet" actions={<SeedDefaultRulesButton />}>
          Turn on the usual rules: a cleaning after each check-out and a check of the villa before each arrival.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Rules that work", value: `${on} of ${rules.length}`, share: on / rules.length }}
            rest={[
              { label: "Tasks made lately", value: runs.filter((r) => r.runStatus === "created").length },
              { label: "Did not work", value: failed, sub: failed ? "see the reason below" : "none", tone: failed ? "danger" : undefined },
            ]}
          />
          <WorkCard title="Rules" count={rules.length}>
            <ul className="stays runs">
              {rules.map((r) => (
                <li key={r.id}>
                  <div className="who">
                    <b>{r.ruleName}</b>
                    <small>{r.villaCode ?? "All villas"}</small>
                  </div>
                  <div className="said">
                    {ruleTime({ ...r, anchor: ruleAnchor(r) })}
                    <small>{`Makes the task “${nameOfTask(r.titleTemplate)}”`}</small>
                  </div>
                  <StateDot tone={r.status === "active" ? "ok" : "quiet"}>{r.status === "active" ? "Works" : "Off"}</StateDot>
                  <span className="at">{r.priority === "normal" ? "" : `${humanize(r.priority)} priority`}</span>
                </li>
              ))}
            </ul>
          </WorkCard>
          <WorkCard title="Last work of the rules">
            {runs.length === 0 ? (
              <p className="case-none">The rules have not worked yet. They start with the next booking.</p>
            ) : (
              <ul className="stays runs">
                {runs.slice(0, 40).map((r) => {
                  const run = RUN[r.runStatus] ?? RUN.failed!;
                  return (
                    <li key={r.id}>
                      <div className="who">
                        <Link href={`/dashboard/bookings/${r.bookingId}`}>{r.bookingCode ? `Booking ${r.bookingCode}` : "A booking"}</Link>
                      </div>
                      <div className="said">
                        {r.ruleName ?? "A rule that was deleted"}
                        <small>{reasonOf(r.reason)}</small>
                      </div>
                      {r.taskId ? (
                        <Link className="desk-link" href={`/dashboard/operations/tasks/${r.taskId}`}>
                          <StateDot tone={run.tone}>{run.label}</StateDot>
                        </Link>
                      ) : (
                        <StateDot tone={run.tone}>{run.label}</StateDot>
                      )}
                      <span className="at">{moment(r.createdAt)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
