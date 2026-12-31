import Link from "next/link";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { soldAsLabel } from "@/features/direct-booking/sold-as";
import { listDirectBookingHolds, staysOfHolds } from "@/features/direct-booking/services";
import { guestsSaid, holdSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";
import { CRUMB, Groups, HOME, LinkBack, StayRow, stayWhen } from "../_rows";

export const metadata = { title: "Held dates" };
export const dynamic = "force-dynamic";

const STATES = ["active", "converted", "expired", "cancelled", "rejected"] as const;
type State = (typeof STATES)[number];

export default async function DirectBookingHoldsPage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const asked = (await searchParams)?.status;
  const status = STATES.includes(asked as State) ? (asked as State) : undefined;
  const organizationId = await requireOrgId();
  const rows = await listDirectBookingHolds(organizationId, { status, limit: 200 });
  const [photos, stays] = await Promise.all([
    getVillaHeroUrls([...new Set(rows.map((r) => r.hold.villaId))]).catch((): Record<string, string> => ({})),
    staysOfHolds(organizationId, rows.map((r) => r.hold.id)),
  ]);

  const line = (states: string[]) =>
    rows
      .filter((r) => states.includes(r.hold.status))
      .map(({ hold: h, villaName, villaCode }) => {
        const guest = stays.get(h.id)?.guest;
        return (
          <StayRow
            key={h.id}
            photo={photos[h.villaId]}
            code={villaCode}
            href={`${HOME}/${h.id}`}
            title={soldAsLabel(h.quoteSnapshotJson, villaName ?? villaCode) ?? "Villa"}
            sub={`${stayWhen(h)}, ${guest ?? guestsSaid(h.guestCount)}`}
            main={sum(h.totalMinor, h.currency)}
            mainSub={h.status === "active" ? `Until ${stayMoment(h.expiresAt)}` : `Held ${stayMoment(h.createdAt)}`}
            said={holdSaid(h.status)}
            past={["expired", "cancelled", "rejected"].includes(h.status)}
          />
        );
      });

  return (
    <div className="work">
      <WorkHead
        crumb={CRUMB}
        title="Held dates"
        lead="The dates are closed for everyone else while a guest decides and pays."
        actions={
          <Link href={`${HOME}/new`} className="btn btn-primary">
            Hold dates for a guest
          </Link>
        }
      />
      {status && <LinkBack href={`${HOME}/holds`}>Show all held dates</LinkBack>}
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title={status ? "Nothing here" : "No dates were held yet"}>
          Dates are held when a guest chooses them on your booking site, or when you hold them for a guest.
        </WorkEmpty>
      ) : (
        <WorkCard title="Held dates" count={rows.length} note={rows.length === 200 ? "The newest 200 are shown." : undefined}>
          <Groups
            groups={[
              { title: "Held now", rows: line(["active"]) },
              { title: "Became bookings", rows: line(["converted"]) },
              { title: "Released", rows: line(["expired", "cancelled", "rejected"]), folded: !status },
            ]}
          />
        </WorkCard>
      )}
    </div>
  );
}
