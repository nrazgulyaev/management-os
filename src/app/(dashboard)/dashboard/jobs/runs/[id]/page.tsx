import { notFound } from "next/navigation";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { RunNowButton } from "@/components/jobs/job-buttons";
import { howLong, jobName, jobText, runState, STARTED_BY } from "@/components/jobs/words";
import { DataView } from "@/components/ui/data-view";
import { getJobRunById } from "@/features/jobs/services";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "One run" };
export const dynamic = "force-dynamic";

const LEVEL = { debug: ["Detail", "quiet"], info: ["Note", "ok"], warning: ["Careful", "warn"], error: ["Problem", "danger"] } as const;

export default async function JobRunDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const run = await getJobRunById(id);
  if (!run) notFound();
  const state = runState(run.status);
  const said = run.errorMessage || run.resultSummary;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/jobs/runs", label: "History" }} title={jobName(run.jobKey)} lead={jobText(run.jobKey)} actions={<RunNowButton jobKey={run.jobKey} />} />
      <FigureStrip
        lead={{ label: "How it went", value: state.label, sub: moment(run.startedAt) }}
        rest={[
          { label: "Took", value: howLong(run.durationMs) || "Not finished" },
          { label: "Started", value: STARTED_BY[run.triggerType] ?? "By itself", sub: run.createdByName ?? undefined },
        ]}
      />
      {said && (
        <WorkCard title={run.errorMessage ? "What went wrong" : "Result"}>
          <p className={`case-none${run.errorMessage ? " text-danger" : ""}`}>{said}</p>
        </WorkCard>
      )}
      {run.metrics && Object.keys(run.metrics).length > 0 && (
        <WorkCard title="In figures">
          <DataView value={run.metrics} />
        </WorkCard>
      )}
      <WorkCard title="Step by step" count={run.events.length || undefined}>
        {run.events.length === 0 ? (
          <p className="case-none">No steps were written down.</p>
        ) : (
          <ul className="stays runs steps">
            {run.events.map((e) => {
              const [label, tone] = LEVEL[e.level as keyof typeof LEVEL] ?? LEVEL.info;
              return (
                <li key={e.id}>
                  <div className="who">
                    <b>{e.message}</b>
                  </div>
                  <div className="said">{e.metadata && <DataView value={e.metadata} />}</div>
                  <StateDot tone={tone}>{label}</StateDot>
                  <span className="at">{moment(e.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
