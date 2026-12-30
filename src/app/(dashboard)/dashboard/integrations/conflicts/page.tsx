import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ConflictRow } from "@/components/integrations/conflict-row";
import { listBookingConflicts } from "@/features/integrations/calendar-sync/services";

export const metadata = { title: "Overlapping stays" };
export const dynamic = "force-dynamic";

export default async function BookingConflictsPage() {
  const conflicts = await listBookingConflicts();
  const open = conflicts.filter((c) => ["open", "acknowledged"].includes(c.status));
  const past = conflicts.filter((c) => !["open", "acknowledged"].includes(c.status));
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/integrations", label: "Calendar links" }} title="Overlaps" lead="Stays from other calendars that do not fit with the bookings here." />
      <DbStatusNotice />
      {conflicts.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No overlaps">
          When a stay from another calendar lands on taken dates, it appears here at once.
        </WorkEmpty>
      ) : (
        <>
          <WorkCard title="To settle" count={open.length}>
            {open.length === 0 ? (
              <p className="case-none">Everything is settled.</p>
            ) : (
              <ul className="stays overlaps">
                {open.map((c) => (
                  <ConflictRow key={c.id} conflict={c} />
                ))}
              </ul>
            )}
          </WorkCard>
          {past.length > 0 && (
            <WorkCard title="Settled" count={past.length}>
              <ul className="stays overlaps">
                {past.map((c) => (
                  <ConflictRow key={c.id} conflict={c} />
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
    </div>
  );
}
