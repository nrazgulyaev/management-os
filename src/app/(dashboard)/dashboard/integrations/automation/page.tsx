import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { RuleButtons, RuleFormButton, RunAutomationButton, SeedDefaultRulesButton } from "@/components/integrations/automation-actions";
import { moment } from "@/components/integrations/calendar-link-rows";
import { RUN, reasonOf, ruleTime } from "@/components/integrations/words";
import { requireOrgId } from "@/features/auth/require-org";
import { ruleAnchor } from "@/features/booking-automation/due";
import { offsetParts, TASK_KINDS, type TaskKind, type TaskRuleForm } from "@/features/booking-automation/schema";
import { listBookingAutomationRules, listBookingAutomationRuns, listTaskRuleOptions, type AutomationRuleRow } from "@/features/booking-automation/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Tasks made from bookings" };
export const dynamic = "force-dynamic";

const PRIORITY: Record<string, string> = { low: "Can wait", high: "Important", urgent: "Urgent" };

const formOf = (r: AutomationRuleRow): TaskRuleForm => ({
  id: r.id,
  name: r.ruleName,
  kind: r.taskCategory in TASK_KINDS ? (r.taskCategory as TaskKind) : "concierge",
  anchor: ruleAnchor(r),
  ...offsetParts(r.dueOffsetMinutes),
  priority: r.priority as TaskRuleForm["priority"],
  place: r.villaId ? `v:${r.villaId}` : r.projectId ? `p:${r.projectId}` : "",
  checklistKey: r.checklistTemplateKey ?? "",
  assignedTo: r.assigneeName ? (r.assignedTo ?? "") : "",
});

export default async function AutomationPage() {
  const organizationId = await requireOrgId();
  const [tools, ctx, rules, runs] = await Promise.all([
    safeQuery("integrations.automation.tools", getWorkTools(organizationId), NO_TOOLS),
    getCurrentUserContext(),
    listBookingAutomationRules(),
    listBookingAutomationRuns(),
  ]);
  const options = hasPermission(ctx, "automation.write") ? await listTaskRuleOptions(organizationId) : null;
  const on = rules.filter((r) => r.status === "active").length;
  const failed = runs.filter((r) => r.runStatus === "failed").length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/integrations", label: "Calendar links" }}
        title="Tasks made from bookings"
        lead="A rule says: for every booking, make this task, so long before or after the guest comes or leaves."
        actions={
          <>
            {tools.automations && (
              <Link href="/dashboard/guest-journey/rules" className="btn btn-ghost">
                Messages to guests
              </Link>
            )}
            {options && rules.length > 0 && <RunAutomationButton />}
            {options && <RuleFormButton options={options} />}
          </>
        }
      />
      <DbStatusNotice />
      {rules.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="No rules yet" actions={options && <SeedDefaultRulesButton />}>
          Turn on the usual rules: a cleaning after each check-out and a check of the villa before each arrival. Or add your own.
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
            <ul className="stays runs task-rules">
              {rules.map((r) => (
                <li key={r.id}>
                  <div className="who">
                    <b>{r.ruleName}</b>
                    <small>{r.villaCode ?? (r.projectName ? `All villas of ${r.projectName}` : "All villas")}</small>
                  </div>
                  <div className="said">
                    {ruleTime({ ...r, anchor: ruleAnchor(r) })}
                    <small>{[TASK_KINDS[r.taskCategory as TaskKind] ?? "Task", PRIORITY[r.priority], r.assigneeName && `for ${r.assigneeName}`].filter(Boolean).join(", ")}</small>
                  </div>
                  <StateDot tone={r.status === "active" ? "ok" : "quiet"}>{r.status === "active" ? "Works" : "On pause"}</StateDot>
                  {options && r.own && (
                    <div className="acts">
                      <RuleFormButton options={options} value={formOf(r)} />
                      <RuleButtons id={r.id} name={r.ruleName} on={r.status === "active"} cleaning={r.taskCategory === "housekeeping" && ruleAnchor(r) === "check-out"} />
                    </div>
                  )}
                  {!r.own && <span className="at">Standard rule</span>}
                </li>
              ))}
            </ul>
          </WorkCard>
          <WorkCard title="How it works">
            <ol className="rule-steps">
              <li>
                <b>A booking comes</b>
                <p>From a platform, from your site or added by hand. Every rule that works is checked at once.</p>
              </li>
              <li>
                <b>The task is made</b>
                <p>
                  With its villa, date, hour and checklist, in <Link href="/dashboard/operations/tasks">Tasks</Link>. If such a task is already there, a second one is not made.
                </p>
              </li>
              <li>
                <b>Somebody gets it</b>
                <p>
                  Cleanings go to a free cleaner by the <Link href="/dashboard/operations/housekeeping">cleaning schedule</Link>. Other tasks go to the person in the rule, or wait until you give them out.
                </p>
              </li>
            </ol>
          </WorkCard>
          <WorkCard title="Last work of the rules">
            {runs.length === 0 ? (
              <p className="case-none">The rules have not worked yet. They start with the next booking. For bookings that are already here, press “Make tasks for bookings already here”.</p>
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
