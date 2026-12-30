import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { JobRows } from "@/components/service-fulfilment/job-rows";
import { AGREEING, COMING, TO_GIVE } from "@/features/service-fulfilment/fulfilment-words";
import { loadJobPictures } from "@/features/service-fulfilment/job-pictures";
import { listGuestServiceFulfilments } from "@/features/service-fulfilment/services";

export const metadata = { title: "Service jobs" };
export const dynamic = "force-dynamic";

const GROUPS = [
  { title: "To give out", has: TO_GIVE },
  { title: "Waiting for the supplier", has: AGREEING },
  { title: "Coming up", has: COMING },
  { title: "Not done", has: ["failed"] },
  { title: "Done and closed", has: ["completed", "cancelled", "no_show"] },
];

export default async function FulfilmentsListPage() {
  const jobs = await listGuestServiceFulfilments({ limit: 200 });
  const pictures = await loadJobPictures(jobs);
  const orders = (
    <Link href="/dashboard/guest-services/orders" className="btn btn-secondary">
      Open the orders
    </Link>
  );
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/service-fulfilment", label: "Who does the work" }} title="Jobs" lead="Each job is one order of a guest, given to a supplier or a colleague." actions={jobs.length > 0 && orders} />
      {jobs.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No jobs yet" actions={orders}>
          Open an order and make a job from it when a supplier or a colleague should do it.
        </WorkEmpty>
      ) : (
        GROUPS.map((g) => ({ ...g, rows: jobs.filter((j) => g.has.includes(j.fulfilment.status)) }))
          .filter((g) => g.rows.length > 0)
          .map((g) => (
            <WorkCard key={g.title} title={g.title} count={g.rows.length}>
              <JobRows jobs={g.rows} {...pictures} />
            </WorkCard>
          ))
      )}
    </div>
  );
}
