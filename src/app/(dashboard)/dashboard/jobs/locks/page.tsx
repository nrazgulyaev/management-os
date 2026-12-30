import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { moment } from "@/components/integrations/calendar-link-rows";
import { FreeLockButton, FreeOldLocksButton } from "@/components/jobs/job-buttons";
import { JobHead } from "@/components/jobs/job-head";
import { jobName } from "@/components/jobs/words";
import { QueryWarningCard } from "@/components/system/query-warning-card";
import { listJobLocks } from "@/features/jobs/locks";
import { safeList } from "@/features/system/db-health";

export const metadata = { title: "Stuck work" };
export const dynamic = "force-dynamic";

const at = (d: unknown) => moment(new Date(d as Date).toISOString());

export default async function JobLocksPage() {
  const result = await safeList("job_locks.list", () => listJobLocks());
  const now = Date.now();
  const busy = result.value.filter((l) => l.status === "locked").map((l) => ({ ...l, stuck: new Date(l.expiresAt).getTime() < now }));
  const stuck = busy.filter((l) => l.stuck);

  return (
    <div className="work">
      <JobHead on="/dashboard/jobs/locks" title="Stuck work" lead="Each job runs once at a time. If one stopped halfway, it holds its place until you free it." actions={stuck.length > 0 && <FreeOldLocksButton />} />
      <QueryWarningCard result={result} tableName="job_locks" />
      {busy.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="Nothing is stuck">
          Everything that ran has finished and freed its place.
        </WorkEmpty>
      ) : (
        <WorkCard title="Running or stuck" count={busy.length}>
          <ul className="stays launch">
            {busy.map((l) => (
              <li key={l.id}>
                <div className="who">
                  <b>{jobName(l.jobKey)}</b>
                </div>
                <div className="said">
                  {`Started ${at(l.lockedAt)}`}
                  <small>{l.stuck ? `Should have finished by ${at(l.expiresAt)}` : `Has time until ${at(l.expiresAt)}`}</small>
                </div>
                <StateDot tone={l.stuck ? "danger" : "warn"}>{l.stuck ? "Stuck" : "Works now"}</StateDot>
                <div className="acts">
                  <FreeLockButton jobKey={l.jobKey} />
                </div>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
