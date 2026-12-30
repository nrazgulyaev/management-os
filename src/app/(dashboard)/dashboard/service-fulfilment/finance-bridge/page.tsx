import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { BridgeFulfilmentButton, BridgePendingButton } from "@/components/service-fulfilment/buttons";
import { JobRows } from "@/components/service-fulfilment/job-rows";
import { sumsSaid } from "@/features/guest-services/service-words";
import { loadJobPictures } from "@/features/service-fulfilment/job-pictures";
import { listGuestServiceFulfilments, type FulfilmentRow } from "@/features/service-fulfilment/services";

export const metadata = { title: "Sums of service jobs" };
export const dynamic = "force-dynamic";

const SETTLED = ["bridged", "skipped_no_amount", "reversed"];

function ours(rows: FulfilmentRow[]) {
  const by = new Map<string, bigint>();
  for (const { fulfilment: f } of rows) if (f.marginMinor !== null) by.set(f.currency, (by.get(f.currency) ?? 0n) + f.marginMinor);
  return sumsSaid([...by].map(([currency, minor]) => ({ currency, minor })));
}

export default async function FinanceBridgePage() {
  const done = await listGuestServiceFulfilments({ status: "completed", limit: 200 });
  const pictures = await loadJobPictures(done);
  const waiting = done.filter((j) => !SETTLED.includes(j.income ?? "pending"));
  const settled = done.filter((j) => SETTLED.includes(j.income ?? "pending"));
  const added = settled.filter((j) => j.income === "bridged");
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/service-fulfilment", label: "Who does the work" }}
        title="Sums in the accounts"
        lead="The guest's price goes into income and our cost into expenses. If the order has added the price already, only the cost is added."
        actions={waiting.length > 0 && <BridgePendingButton />}
      />
      {done.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No finished jobs yet">
          When a job is done, its sums wait here until you add them to the accounts.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "To add", value: waiting.length, sub: waiting.length > 0 ? `Our part ${ours(waiting)}` : "Everything is in the accounts" }}
            rest={[{ label: "In the accounts", value: added.length, sub: added.length > 0 ? `Our part ${ours(added)}` : "Nothing is added yet" }]}
          />
          {waiting.length > 0 && (
            <WorkCard title="To add" count={waiting.length}>
              <JobRows jobs={waiting} {...pictures} money action={(j) => <BridgeFulfilmentButton fulfilmentId={j.fulfilment.id} />} />
            </WorkCard>
          )}
          {settled.length > 0 && (
            <WorkCard title="Settled" count={settled.length}>
              <JobRows jobs={settled} {...pictures} money />
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
