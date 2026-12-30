import { StateDot, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { RUN_STATE, stateOf, whySaid } from "@/components/guest-journey/words";
import { listGuestJourneyRuns } from "@/features/guest-journey/services";
import { stayMoment } from "@/lib/stay-dates";
import { Filter, JourneyHead, StayCell, photosOf } from "@/components/guest-journey/journey-parts";

export const metadata = { title: "Guest journey history" };
export const dynamic = "force-dynamic";

const SHOW = [
  { key: "", label: "Everything" },
  { key: "pending", label: "Coming" },
  { key: "executed", label: "Done" },
  { key: "skipped", label: "Skipped" },
  { key: "failed", label: "Did not work" },
] as const;
type Status = Exclude<(typeof SHOW)[number]["key"], "">;

export default async function JourneyRunsPage({ searchParams }: { searchParams: Promise<{ show?: string; status?: string }> }) {
  const sp = await searchParams;
  const tab = SHOW.find((s) => s.key === (sp.show ?? sp.status)) ?? SHOW[0];
  const rows = await listGuestJourneyRuns({ status: (tab.key || undefined) as Status | undefined, limit: 100 });
  const photos = await photosOf(rows);
  return (
    <div className="work">
      <JourneyHead on="/runs" title="History" lead="What each rule did for each guest. Nobody gets the same thing twice." />
      {rows.length === 0 && !tab.key ? (
        <WorkEmpty photo="villa-pool-2" title="Nothing has happened yet">
          When a rule is on and a booking comes near, its steps appear here.
        </WorkEmpty>
      ) : (
        <WorkCard title={tab.label} count={rows.length} aside={<Filter label="Which steps" now={tab.key} options={[...SHOW]} />}>
          {rows.length === 0 ? (
            <p className="case-none">Nothing here.</p>
          ) : (
            <ul className="stays alarms offers">
              {rows.map((r) => {
                const state = stateOf(RUN_STATE, r.run.status);
                const at = r.run.executedAt ?? r.run.scheduledFor;
                return (
                  <li key={r.run.id}>
                    <StayCell row={r} bookingId={r.run.bookingId} photos={photos} />
                    <div className="said">
                      {r.rule?.name ?? "A rule that was removed"}
                      <small>{whySaid(r.run.skipReason ?? r.run.errorMessage)}</small>
                    </div>
                    <StateDot tone={state.tone}>{state.label}</StateDot>
                    <span className="acts at">{at ? stayMoment(at) : "No date yet"}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
