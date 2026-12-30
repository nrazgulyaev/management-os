import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkLinks } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { AddUsualJobsButton, RunNowButton } from "@/components/jobs/job-buttons";
import { JobHead } from "@/components/jobs/job-head";
import { RunRows } from "@/components/jobs/run-rows";
import { jobName, jobText, runState, whenRuns } from "@/components/jobs/words";
import { QueryWarningCard } from "@/components/system/query-warning-card";
import { listJobDefinitions, listJobRuns } from "@/features/jobs/services";
import { listNotifications } from "@/features/notifications/services";
import { safeList } from "@/features/system/db-health";

export const metadata = { title: "Background jobs" };
export const dynamic = "force-dynamic";

export default async function JobsHomePage() {
  const [defsResult, runsResult, waiting] = await Promise.all([
    safeList("job_definitions", () => listJobDefinitions()),
    safeList("job_runs", () => listJobRuns({ limit: 100 })),
    safeList("notification_queue", () => listNotifications({ status: "queued", limit: 50 })),
  ]);
  const bad = (s: string | null) => s === "failed" || s === "partial_success";
  const defs = [...defsResult.value].sort((a, b) => Number(bad(b.lastRunStatus)) - Number(bad(a.lastRunStatus)));
  const well = defs.filter((d) => d.enabled && !bad(d.lastRunStatus)).length;
  const on = defs.filter((d) => d.enabled).length;
  const dayAgo = Date.now() - 86_400_000;
  const today = runsResult.value.filter((r) => new Date(r.startedAt).getTime() >= dayAgo);
  const failed = today.filter((r) => r.status === "failed").length;

  return (
    <div className="work">
      <JobHead on="/dashboard/jobs" title="Work the system does by itself" lead="It reads calendars, sends messages and makes tasks on time. You can also start any of it by hand." actions={defs.length > 0 && <AddUsualJobsButton />} />
      <DbStatusNotice />
      <QueryWarningCard result={defsResult} tableName="job_definitions" />
      <QueryWarningCard result={runsResult} tableName="job_runs" />
      {defs.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="Nothing here yet" actions={<AddUsualJobsButton className="btn btn-primary" />}>
          Add the usual work: calendars every few minutes, messages, regular care of the villas, letters about the day.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Works well", value: `${well} of ${on}`, share: on ? well / on : 0, sub: "by the last time each one ran" }}
            rest={[
              { label: "Ran in 24 hours", value: today.length },
              { label: "Did not work", value: failed, sub: "in 24 hours", tone: failed ? "danger" : undefined },
              { label: "Messages waiting", value: waiting.value.length },
            ]}
          />
          <WorkCard title="All of it" count={defs.length}>
            <ul className="stays launch">
              {defs.map((d) => {
                const state = !d.enabled ? { label: "Off", tone: "quiet" as const } : d.lastRunStatus ? runState(d.lastRunStatus) : { label: "Not yet", tone: "quiet" as const };
                return (
                  <li key={d.id}>
                    <div className="who">
                      <b>{jobName(d.key)}</b>
                      <small>{whenRuns(d.scheduleCron)}</small>
                    </div>
                    <div className="said">
                      {jobText(d.key) || d.description}
                      <small>{d.lastRunAt ? `Last time ${moment(new Date(d.lastRunAt).toISOString())}` : "Has not run yet"}</small>
                    </div>
                    <StateDot tone={state.tone}>{state.label}</StateDot>
                    <div className="acts">
                      <RunNowButton jobKey={d.key} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </WorkCard>
          {runsResult.value.length > 0 && (
            <WorkCard title="Last runs" aside={<WorkLinks label="More" links={[{ href: "/dashboard/jobs/runs", label: "All history" }]} />}>
              <RunRows runs={runsResult.value.slice(0, 8)} />
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
