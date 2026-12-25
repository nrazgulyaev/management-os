import { humanize } from "@/lib/display";
import Link from "next/link";
import { FigureStrip, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { askedDay, DayStep, longDay, shiftDay, StayPanel } from "@/components/front-office/stay-parts";
import { listDepartures } from "@/features/front-office/services";
import { CheckOutButton } from "@/components/front-office/check-in-out-buttons";
import { ExpectedCheckoutEditor } from "@/components/front-office/expected-checkout-editor";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate, stayDay } from "@/lib/stay-dates";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { StayTime, type StayTimeVM } from "@/components/stay-times/stay-time";
import { openCars, stayTimeViews } from "@/features/stay-times/view";

export const metadata = { title: "Departures" };
export const dynamic = "force-dynamic";

const CLEANING: Record<string, { tone: Tone; words: string }> = {
  open: { tone: "warn", words: "Planned" },
  scheduled: { tone: "warn", words: "Planned" },
  in_progress: { tone: "warn", words: "In progress" },
  needs_review: { tone: "warn", words: "Waiting for a check" },
  blocked: { tone: "danger", words: "Blocked" },
  completed: { tone: "ok", words: "Done" },
};

export default async function DeparturesPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const sp = await searchParams;
  const day = askedDay(sp.date);
  const isToday = day === baliDate();
  // Guests who should have left earlier belong to today only.
  const rows = (await listDepartures(new Date(`${day}T04:00:00Z`), { desk: true })).filter((r) => isToday || r.checkOutDate === day);
  const photos = await getVillaHeroUrls(rows.map((r) => r.villaId)).catch((): Record<string, string> => ({}));
  const org = await requireOrgId();
  const ids = rows.map((r) => r.bookingId);
  const [times, cars] = await Promise.all([
    safeQuery(
      "departures.stayTimes",
      stayTimeViews(
        org,
        rows
          .filter((r) => r.bookingStatus !== "checked_out")
          .map((r) => ({ id: r.bookingId, side: "departure" as const, date: r.checkOutDate, mayAsk: r.checkOutDate >= baliDate() && shiftDay(baliDate(), 1) >= r.checkOutDate })),
      ),
      {} as Record<string, StayTimeVM>,
    ),
    safeQuery("departures.cars", openCars(org, ids), new Set<string>()),
  ]);

  const left = rows.filter((r) => r.bookingStatus === "checked_out").length;
  const lateAsks = rows.filter((r) => r.lateCheckoutRequestStatus === "requested" || r.lateCheckoutRequestStatus === "reviewing").length;
  const sameDay = rows.filter((r) => r.nextArrivalBookingId).length;
  const overdue = rows.filter((r) => r.checkOutDate < day).length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/front-office", label: "Front desk" }}
        title="Departures"
        lead={longDay(day)}
        actions={<DayStep path="/dashboard/front-office/departures" day={day} />}
      />

      {rows.length === 0 ? (
        <WorkEmpty
          photo="villa-hillside"
          title={isToday ? "Nobody leaves today" : "Nobody leaves on this day"}
          actions={
            <>
              <Link href={`/dashboard/front-office/departures?date=${shiftDay(day, 1)}`} className="btn btn-primary">
                Look at the next day
              </Link>
              <Link href="/dashboard/front-office/in-house" className="btn btn-secondary">
                Guests in the house
              </Link>
            </>
          }
        >
          Every guest who leaves gets a card here: the agreed time, the cleaning after them and whether the next guest comes the same day.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: isToday ? "Leaving today" : "Leaving",
              value: rows.length,
              share: left / rows.length,
              sub: left === rows.length ? "Everyone has checked out" : `${left} checked out, ${rows.length - left} still in the villa`,
            }}
            rest={[
              { label: "New guest the same day", value: sameDay, sub: sameDay === 1 ? "villa to turn around" : "villas to turn around" },
              { label: "Late check-out to answer", value: lateAsks, sub: "asked by guests", tone: lateAsks > 0 ? "danger" : undefined },
              ...(overdue > 0 ? [{ label: "Should have left", value: overdue, sub: "before today", tone: "danger" as const }] : []),
            ]}
          />
          <ul className="stay-panels">
            {rows.map((r) => {
              const gone = r.bookingStatus === "checked_out";
              const late = r.checkOutDate < day;
              const cleaning = r.cleaningTaskStatus ? CLEANING[r.cleaningTaskStatus] : undefined;
              const time = times[r.bookingId];
              const lateAsk = r.lateCheckoutRequestStatus;
              return (
                <StayPanel
                  key={r.bookingId}
                  photo={photos[r.villaId]}
                  villa={r.villaCode ?? "Villa"}
                  corner={gone ? "left" : undefined}
                  href={`/dashboard/bookings/${r.bookingId}`}
                  guest={r.guestDisplay}
                  meta={r.bookingCode}
                  steps={[
                    {
                      label: "Check-out",
                      value: gone ? "Done" : late ? `Was due ${stayDay(r.checkOutDate)}` : r.bookingStatus === "checked_in" ? "To do" : "Never checked in",
                      tone: gone ? "ok" : late ? "danger" : r.bookingStatus === "checked_in" ? "quiet" : "warn",
                    },
                    {
                      label: "Late check-out",
                      value: lateAsk ? String(humanize(lateAsk)) : "Not asked",
                      tone: lateAsk === "requested" || lateAsk === "reviewing" ? "danger" : lateAsk === "approved" ? "ok" : "quiet",
                    },
                    {
                      label: "Cleaning",
                      value: cleaning?.words ?? (r.cleaningTaskStatus ? String(humanize(r.cleaningTaskStatus)) : "Not planned"),
                      tone: cleaning?.tone ?? (r.nextArrivalBookingId ? "danger" : "quiet"),
                    },
                    {
                      label: "Next guest",
                      value: r.nextArrivalBookingId ? "Arrives the same day" : "Not that day",
                      tone: r.nextArrivalBookingId ? "warn" : "quiet",
                    },
                  ]}
                  extra={
                    !gone && (
                      <div className="stay-line">
                        <span>Leaves at</span>
                        <ExpectedCheckoutEditor bookingId={r.bookingId} expectedCheckoutAt={r.expectedCheckoutAt} />
                        {time && (!time.known || time.outside) && (
                          <StayTime bookingId={r.bookingId} guest={r.guestDisplay} time={time.known ? { ...time, text: "later than the check-out time" } : time} />
                        )}
                        {time?.words && <q>{time.words}</q>}
                        {cars.has(r.bookingId) && <Link href="/dashboard/operations/service-requests">Car asked for</Link>}
                      </div>
                    )
                  }
                >
                  {!gone && <CheckOutButton bookingId={r.bookingId} bookingStatus={r.bookingStatus} />}
                </StayPanel>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
