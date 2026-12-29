import { humanize } from "@/lib/display";
import Link from "next/link";
import { FigureStrip, WorkEmpty, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { askedDay, DayStep, longDay, shiftDay, StayPanel } from "@/components/front-office/stay-parts";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate } from "@/lib/stay-dates";
import { listArrivals } from "@/features/front-office/services";
import { listGuestTips } from "@/features/front-office/guest-tips";
import { StayTime, type StayTimeVM } from "@/components/stay-times/stay-time";
import { stayTimeViews } from "@/features/stay-times/view";
import { GuestTip } from "@/components/front-office/guest-tip";
import { safeQuery } from "@/lib/development/safe-query";
import { CheckinApproveButton } from "@/components/front-office/checkin-approve-button";
import { getCheckinStatusMap, getGuestIdMap } from "@/features/checkins/queries";
import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getWorkTools } from "@/features/workspace/tools";
import { guestIdReadinessForBookings } from "@/lib/identity-docs/core";
import { cleanerName } from "@/components/operations/cleaning/prepare";
import { stepWords } from "@/components/operations/cleaning/words";
import { loadCleaningPlan } from "@/features/operations/cleaning-plan";
import type { GuestIdReadiness } from "@/lib/identity-docs/rules";

export const metadata = { title: "Arrivals" };
export const dynamic = "force-dynamic";

const READINESS: Record<string, { tone: Tone; words: string }> = {
  ready: { tone: "ok", words: "Ready" },
  occupied: { tone: "warn", words: "Still occupied" },
  cleaning: { tone: "warn", words: "Being cleaned" },
  inspection: { tone: "warn", words: "Being checked" },
  dirty: { tone: "danger", words: "Not cleaned" },
  out_of_order: { tone: "danger", words: "Out of order" },
  maintenance_block: { tone: "danger", words: "Closed for repairs" },
};

const ONLINE: Record<string, { tone: Tone; words: string }> = {
  submitted: { tone: "danger", words: "Waiting for your review" },
  in_progress: { tone: "warn", words: "Guest is filling it in" },
  approved: { tone: "ok", words: "Approved" },
  code_issued: { tone: "ok", words: "Door code sent" },
};

export default async function ArrivalsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const sp = await searchParams;
  const day = askedDay(sp.date);
  const rows = await listArrivals(new Date(`${day}T04:00:00Z`), { includeCheckedIn: true });
  const checkinMap = await getCheckinStatusMap(rows.map((r) => r.bookingId));
  const guestIdMap = await getGuestIdMap(rows.map((r) => r.bookingId));
  const idReadiness = await guestIdReadinessForBookings(
    requireDb(),
    await requireOrgId(),
    rows.map((r) => r.bookingId),
  );
  const tips = await safeQuery("arrivals.guestTips", requireOrgId().then((org) => listGuestTips(org, rows.map((r) => r.bookingId), { time: false })), {} as Record<string, string[]>);
  const times = await safeQuery(
    "arrivals.stayTimes",
    requireOrgId().then((org) =>
      stayTimeViews(
        org,
        rows
          .filter((r) => r.bookingStatus !== "checked_in")
          .map((r) => ({ id: r.bookingId, side: "arrival" as const, date: day, mayAsk: r.bookingStatus === "confirmed" && day >= baliDate() && day <= shiftDay(baliDate(), 7) })),
      ),
    ),
    {} as Record<string, StayTimeVM>,
  );
  const photos = await getVillaHeroUrls(rows.map((r) => r.villaId)).catch((): Record<string, string> => ({}));
  const registration = hasPermission(await getCurrentUserContext(), "bookings.write") && (await requireOrgId().then(getWorkTools).catch(() => null))?.stayTax;

  const isToday = day === baliDate();
  // On a past day only the stored state is left.
  const plan = day < baliDate() ? null : await requireOrgId().then((org) => loadCleaningPlan(org, day));
  const villaStep = (r: (typeof rows)[number]) => {
    const v = plan?.villas.find((x) => x.villaId === r.villaId);
    const w = v && r.bookingStatus !== "checked_in" ? stepWords(v, cleanerName(plan!)) : null;
    return w ? { value: w.short.replace(/^Villa ready$/, "Ready"), tone: w.tone } : stepOf(READINESS[r.readinessStatus], "Ready");
  };
  const arrived = rows.filter((r) => r.bookingStatus === "checked_in").length;
  const ready = rows.filter((r) => villaStep(r).value === "Ready").length;
  const blocked = rows.filter((r) => ["out_of_order", "maintenance_block"].includes(r.readinessStatus)).length;
  const toReview = rows.filter((r) => checkinMap[r.bookingId] === "submitted").length;
  const requests = rows.filter((r) => r.hasOpenServiceRequest).length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/front-office", label: "Front desk" }}
        title="Arrivals"
        lead={longDay(day)}
        actions={
          <>
            <DayStep path="/dashboard/front-office/arrivals" day={day} />
            {registration && (
              <Link href={`/dashboard/front-office/registration?from=${day}&to=${day}`} className="btn btn-secondary btn-sm">
                Guest registration
              </Link>
            )}
          </>
        }
      />

      {rows.length === 0 ? (
        <WorkEmpty
          photo="villa-pool"
          title={isToday ? "Nobody arrives today" : "Nobody arrives on this day"}
          actions={
            <>
              <Link href={`/dashboard/front-office/arrivals?date=${shiftDay(day, 1)}`} className="btn btn-primary">
                Look at the next day
              </Link>
              <Link href="/dashboard/bookings" className="btn btn-secondary">
                All bookings
              </Link>
            </>
          }
        >
          Every guest who checks in gets a card here: is the villa ready, is the online check-in filled in, are the documents there.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: isToday ? "Arriving today" : "Arriving",
              value: rows.length,
              share: ready / rows.length,
              sub: `${ready} of ${rows.length} ${rows.length === 1 ? "villa" : "villas"} ready`,
            }}
            rest={[
              { label: "Already here", value: arrived, sub: arrived === rows.length ? "everyone" : `${rows.length - arrived} still to come` },
              { label: "Check-ins to review", value: toReview, sub: "sent by guests online", tone: toReview > 0 ? "danger" : undefined },
              blocked > 0
                ? { label: "Villas closed", value: blocked, sub: "the guest needs another villa", tone: "danger" }
                : { label: "Open requests", value: requests, sub: "from these guests" },
            ]}
          />
          <ul className="stay-panels">
            {rows.map((r) => {
              const cstatus = checkinMap[r.bookingId];
              const idDoc = guestIdMap[r.bookingId];
              const id = idReadiness[r.bookingId];
              const here = r.bookingStatus === "checked_in";
              return (
                <StayPanel
                  key={r.bookingId}
                  photo={photos[r.villaId]}
                  villa={r.villaCode ?? "Villa"}
                  corner={here ? "here" : undefined}
                  href={`/dashboard/bookings/${r.bookingId}`}
                  guest={r.guestDisplay}
                  vip={r.isVip}
                  meta={[
                    r.guestsCount > 0 ? `${r.guestsCount} ${r.guestsCount === 1 ? "guest" : "guests"}` : null,
                    r.projectName,
                    r.bookingCode,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  steps={[
                    { label: "Villa", ...villaStep(r) },
                    { label: "Online check-in", ...stepOf(cstatus ? ONLINE[cstatus] : undefined, "Not started") },
                    {
                      label: "Documents",
                      ...documentsStep(id, Boolean(idDoc)),
                    },
                    {
                      label: "Check-in",
                      value: here ? "Done" : r.bookingStatus === "tentative" ? "Booking not confirmed" : "To do",
                      tone: here ? "ok" : r.bookingStatus === "tentative" ? "warn" : "quiet",
                    },
                  ]}
                  extra={
                    <>
                      {times[r.bookingId] && (
                        <div className="stay-line">
                          <span>Arrives</span>
                          <StayTime bookingId={r.bookingId} guest={r.guestDisplay} time={times[r.bookingId]} />
                          {times[r.bookingId].words && <q>{times[r.bookingId].words}</q>}
                        </div>
                      )}
                      {r.hasOpenServiceRequest && (
                        <p className="stay-say">
                          This guest has an open request. <Link href="/dashboard/front-office/requests">See requests</Link>
                        </p>
                      )}
                      <GuestTip lines={tips[r.bookingId]} />
                    </>
                  }
                >
                  {cstatus === "submitted" && !here && <CheckinApproveButton bookingId={r.bookingId} />}
                  {(here || r.bookingStatus === "confirmed") && (
                    <Link href={`/dashboard/front-office/checkin/${r.bookingId}`} className={here || cstatus === "submitted" ? "btn btn-secondary" : "btn btn-primary"}>
                      {here ? "Door code" : cstatus === "submitted" ? "Open check-in" : "Check in"}
                    </Link>
                  )}
                </StayPanel>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

const stepOf = (known: { tone: Tone; words: string } | undefined, otherwise: string) => ({
  value: known?.words ?? otherwise,
  tone: known?.tone ?? ("quiet" as const),
});

/** Passports on file; the desk scan counts for the first adult. */
function documentsStep(id: GuestIdReadiness | undefined, scanned: boolean): { value: string; tone: Tone } {
  if (id?.level === "verified") return { value: "Checked", tone: "ok" };
  if (id && (id.rejected > 0 || id.expired > 0)) return { value: "A new photo is needed", tone: "warn" };
  const need = id?.required ?? 1;
  const have = Math.max(id?.uploaded ?? 0, scanned ? 1 : 0);
  if (have === 0) return { value: "No passport yet", tone: "quiet" };
  return { value: have >= need ? `All ${need} received`.replace("All 1", "Passport") : `${have} of ${need} received`, tone: have >= need ? "ok" : "warn" };
}
