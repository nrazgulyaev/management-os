import Link from "next/link";
import { StateDot } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import type { JobRunRow } from "@/features/jobs/services";
import { howLong, jobName, runState, STARTED_BY } from "./words";

export function RunRows({ runs }: { runs: JobRunRow[] }) {
  return (
    <ul className="stays runs">
      {runs.map((r) => {
        const state = runState(r.status);
        return (
          <li key={r.id}>
            <div className="who">
              <Link href={`/dashboard/jobs/runs/${r.id}`}>{jobName(r.jobKey)}</Link>
              <small>{r.createdByName ?? STARTED_BY[r.triggerType] ?? "By itself"}</small>
            </div>
            <div className="said">
              {r.errorMessage || r.resultSummary || "No words left"}
              <small>{r.durationMs !== null && `Took ${howLong(r.durationMs)}`}</small>
            </div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            <span className="at">{moment(r.startedAt)}</span>
          </li>
        );
      })}
    </ul>
  );
}
