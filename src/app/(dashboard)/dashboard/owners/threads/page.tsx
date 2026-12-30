import { WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { canManageEntity } from "@/features/auth/permissions";
import { listOwnerThreadsForMgmt } from "@/features/owner-portal/mgmt-threads";
import { isAiConfigured, isAiDryRun } from "@/lib/env";
import { OwnerThreadsWorkspace } from "./_owner-threads-workspace";

export const metadata = { title: "Letters from owners" };
export const dynamic = "force-dynamic";

const head = <WorkHead crumb={{ href: "/dashboard/owners", label: "Owners" }} title="Letters from owners" lead="Everything the owners write from their cabinet. Your answer appears there at once." />;

export default async function OwnerThreadsPage() {
  if (!(await canManageEntity("owner"))) {
    return (
      <div className="work">
        {head}
        <p className="case-none">Your role does not open letters from owners.</p>
      </div>
    );
  }
  const threads = await listOwnerThreadsForMgmt(100).catch(() => null);
  return (
    <div className="work">
      {head}
      {threads === null ? (
        <p role="alert" className="case-none">
          The letters did not load. Reload the page.
        </p>
      ) : threads.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nobody has written yet">
          When an owner writes from their cabinet, the letter appears here, and you answer from the same page.
        </WorkEmpty>
      ) : (
        <OwnerThreadsWorkspace canDraft={isAiConfigured() && !isAiDryRun()} threads={threads} />
      )}
    </div>
  );
}
