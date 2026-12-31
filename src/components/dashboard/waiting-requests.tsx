import "server-only";
import Link from "next/link";
import { HOME, StayRow, stayWhen } from "@/app/(dashboard)/dashboard/direct-bookings/_rows";
import { WorkCard } from "@/components/dashboard/work-page";
import { hasPermission, type CurrentUserContext } from "@/features/auth/permissions";
import { soldAsLabel } from "@/features/direct-booking/sold-as";
import { listDirectBookingRequests } from "@/features/direct-booking/services";
import { guestsSaid, requestSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { stayMoment } from "@/lib/stay-dates";

const SHOWN = 4;
const HURRY_MS = 6 * 3600_000;

/** Guests of the booking site who wait for an answer: first on the home page of whoever answers. Nothing when nobody waits. */
export async function WaitingRequests({ ctx, organizationId }: { ctx: CurrentUserContext; organizationId: string }) {
  if (!hasPermission(ctx, "direct_booking.approve")) return null;
  const rows = await listDirectBookingRequests(organizationId, { limit: 200 }).catch(() => null);
  if (!rows) {
    return (
      <p role="alert" className="my-4 text-[14px] text-danger">
        Booking requests could not be loaded. Reload the page, or open Direct bookings.
      </p>
    );
  }
  const now = Date.now();
  const waiting = rows
    .flatMap((r) => (r.hold && r.hold.status === "active" && r.hold.expiresAt.getTime() > now && ["submitted", "under_review", "approved"].includes(r.request.status) ? [{ ...r, hold: r.hold }] : []))
    .sort((a, b) => a.hold.expiresAt.getTime() - b.hold.expiresAt.getTime());
  if (waiting.length === 0) return null;
  const shown = waiting.slice(0, SHOWN);
  const photos = await getVillaHeroUrls([...new Set(shown.map((r) => r.hold.villaId))]).catch((): Record<string, string> => ({}));
  return (
    <div className="work my-4">
      <WorkCard title="Guests wait for your answer" count={waiting.length} aside={<Link href={`${HOME}/requests`}>All requests</Link>}>
        <ul className="stays repairs direct">
          {shown.map(({ request: r, hold, villaName, villaCode }) => (
            <StayRow
              key={r.id}
              photo={photos[hold.villaId]}
              code={villaCode}
              href={`${HOME}/requests/${r.id}`}
              title={[r.guestFirstName, r.guestLastName].filter(Boolean).join(" ")}
              sub={[soldAsLabel(hold.quoteSnapshotJson, villaName ?? villaCode), stayWhen(hold), guestsSaid(r.guestCount), sum(hold.totalMinor, hold.currency)].join(", ")}
              main={`Answer by ${stayMoment(hold.expiresAt)}`}
              mainSub="Then the dates are released"
              late={hold.expiresAt.getTime() - now < HURRY_MS}
              said={requestSaid(r.status)}
            />
          ))}
        </ul>
      </WorkCard>
    </div>
  );
}
