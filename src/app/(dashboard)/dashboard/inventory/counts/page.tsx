import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { DateTile, StateDot, WorkCard, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { CountAddButton } from "@/components/inventory-counts/count-buttons";
import { listInventoryCounts } from "@/features/inventory/counts-services";
import { listInventoryLocations } from "@/features/inventory/services";
import { humanize } from "@/lib/display";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Stock counts" };
export const dynamic = "force-dynamic";

const STATE: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Being counted", tone: "warn" },
  submitted: { label: "Waits for approval", tone: "danger" },
  approved: { label: "Approved", tone: "ok" },
  adjusted: { label: "Checked", tone: "ok" },
  cancelled: { label: "Cancelled", tone: "quiet" },
};

export default async function CountsPage() {
  const [rows, locations] = await Promise.all([
    listInventoryCounts(),
    listInventoryLocations(),
  ]);
  const locationOpts = locations.filter((l) => l.status === "active").map((l) => ({ id: l.id, label: l.name }));
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/inventory", label: "Stock" }}
        title="Counts"
        lead="Count the shelf, compare, approve. Approving corrects the stock."
        actions={rows.length > 0 && <CountAddButton locations={locationOpts} />}
      />
      <DbStatusNotice />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No counts yet" actions={<CountAddButton locations={locationOpts} />}>
          Once a month, count one place and compare it with the figures here.
        </WorkEmpty>
      ) : (
        <WorkCard title="All counts" count={rows.length}>
          <ul className="stays stock">
            {rows.map((c) => {
              const state = STATE[c.status] ?? { label: humanize(c.status), tone: "quiet" as Tone };
              return (
                <li key={c.id}>
                  <DateTile iso={baliDate(new Date(c.createdAt))} tone={state.tone} />
                  <div className="who">
                    <Link href={`/dashboard/inventory/counts/${c.id}`}>{c.locationName}</Link>
                    <small>{[c.countCode, c.countedByName].filter(Boolean).join(" · ")}</small>
                  </div>
                  <div className="when">
                    <b>{c.varianceAbs === 0 ? "No difference" : `${c.varianceAbs.toLocaleString("en-GB")} off`}</b>
                    <small>
                      {c.lineCount} {c.lineCount === 1 ? "item" : "items"} counted
                    </small>
                  </div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
