import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { JobHead } from "@/components/jobs/job-head";
import { RunRows } from "@/components/jobs/run-rows";
import { jobName, runState } from "@/components/jobs/words";
import { listJobRuns } from "@/features/jobs/services";

export const metadata = { title: "History of background jobs" };
export const dynamic = "force-dynamic";

const LIMIT = 200;
const FILTERS = ["running", "success", "partial_success", "failed", "skipped"];

export default async function JobRunsPage({ searchParams }: { searchParams: Promise<{ status?: string; jobKey?: string }> }) {
  const sp = await searchParams;
  const status = FILTERS.includes(sp.status ?? "") ? sp.status : undefined;
  const runs = await listJobRuns({ status, jobKey: sp.jobKey, limit: LIMIT });
  const to = (s?: string) => `/dashboard/jobs/runs${s || sp.jobKey ? `?${new URLSearchParams({ ...(s && { status: s }), ...(sp.jobKey && { jobKey: sp.jobKey }) })}` : ""}`;
  const done = runs.filter((r) => r.status === "success").length;
  const failed = runs.filter((r) => r.status === "failed").length;

  return (
    <div className="work">
      <JobHead on="/dashboard/jobs/runs" title="What the system has done" lead={sp.jobKey ? `Only: ${jobName(sp.jobKey)}.` : "Every time a background job ran, and how it went."} />
      {runs.length === 0 && !status ? (
        <WorkEmpty photo="project-aerial" title="No history yet">
          The first run appears here within a few minutes after the work is turned on.
        </WorkEmpty>
      ) : (
        <>
          {!status && (
            <FigureStrip
              lead={{ label: "Went well", value: `${done} of ${runs.length}`, share: done / runs.length, sub: runs.length === LIMIT ? `the last ${LIMIT}` : "all so far" }}
              rest={[
                { label: "Done in part", value: runs.filter((r) => r.status === "partial_success").length },
                { label: "Did not work", value: failed, tone: failed ? "danger" : undefined },
              ]}
            />
          )}
          <WorkCard
            title="Runs"
            count={runs.length < LIMIT ? runs.length : undefined}
            aside={
              <nav className="work-seg" aria-label="How it went">
                {[undefined, ...FILTERS].map((s) => (
                  <Link key={s ?? "all"} href={to(s)} aria-current={s === status ? "page" : undefined}>
                    {s ? runState(s).label : "All"}
                  </Link>
                ))}
              </nav>
            }
          >
            {runs.length === 0 ? <p className="case-none">Nothing like this.</p> : <RunRows runs={runs} />}
          </WorkCard>
        </>
      )}
    </div>
  );
}
