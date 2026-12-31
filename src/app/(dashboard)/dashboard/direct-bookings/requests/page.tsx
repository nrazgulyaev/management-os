import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { soldAsLabel } from "@/features/direct-booking/sold-as";
import { listDirectBookingRequests } from "@/features/direct-booking/services";
import { guestsSaid, requestSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";
import { CRUMB, Groups, HOME, LinkBack, StayRow, stayWhen } from "../_rows";

export const metadata = { title: "Direct booking requests" };
export const dynamic = "force-dynamic";

const STATES = ["submitted", "under_review", "approved", "rejected", "expired", "cancelled", "converted"] as const;
type State = (typeof STATES)[number];

export default async function DirectBookingRequestsPage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const asked = (await searchParams)?.status;
  const status = STATES.includes(asked as State) ? (asked as State) : undefined;
  const organizationId = await requireOrgId();
  const rows = await listDirectBookingRequests(organizationId, { status, limit: 200 });
  const photos = await getVillaHeroUrls([...new Set(rows.map((r) => r.request.villaId))]).catch((): Record<string, string> => ({}));

  const line = (states: string[]) =>
    rows
      .filter((r) => states.includes(r.request.status))
      .map(({ request: r, hold, villaName, villaCode }) => (
        <StayRow
          key={r.id}
          photo={photos[r.villaId]}
          code={villaCode}
          href={`${HOME}/requests/${r.id}`}
          title={[r.guestFirstName, r.guestLastName].filter(Boolean).join(" ")}
          sub={[soldAsLabel(hold?.quoteSnapshotJson, villaName ?? villaCode), hold && stayWhen(hold), guestsSaid(r.guestCount)].filter(Boolean).join(", ")}
          main={hold ? sum(hold.totalMinor, hold.currency) : "No price"}
          mainSub={`Sent ${stayMoment(r.createdAt)}`}
          said={requestSaid(r.status)}
          past={["rejected", "expired", "cancelled"].includes(r.status)}
        />
      ));

  return (
    <div className="work">
      <WorkHead crumb={CRUMB} title="Requests" lead="A guest held the dates and left a name. Approve or decline, then make the booking." />
      {status && <LinkBack href={`${HOME}/requests`}>Show all requests</LinkBack>}
      {rows.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title={status ? "Nothing here" : "No requests yet"}
          actions={
            <Link href={`${HOME}/new`} className="btn btn-primary">
              Hold dates for a guest
            </Link>
          }
        >
          Requests come from your booking site, or from dates you hold for a guest yourself.
        </WorkEmpty>
      ) : (
        <WorkCard title="Requests" count={rows.length} note={rows.length === 200 ? "The newest 200 are shown." : undefined}>
          <Groups
            groups={[
              { title: "Waiting for an answer", rows: line(["submitted", "under_review"]) },
              { title: "Approved, not booked yet", rows: line(["approved"]) },
              { title: "Booked", rows: line(["converted"]) },
              { title: "Did not happen", rows: line(["rejected", "expired", "cancelled"]), folded: !status },
            ]}
          />
        </WorkCard>
      )}
    </div>
  );
}
