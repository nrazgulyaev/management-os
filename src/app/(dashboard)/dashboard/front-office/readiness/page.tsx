import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CheckInButton } from "@/components/front-office/check-in-out-buttons";
import { askedDay, DayStep, longDay, shiftDay, StayPanel, type Step } from "@/components/front-office/stay-parts";
import { OrderCleaningButton, PlanDayButton } from "@/components/operations/cleaning/buttons";
import { cleanerName } from "@/components/operations/cleaning/prepare";
import { StepAction } from "@/components/operations/cleaning/step-action";
import { CleaningTimeline, TimelineKey } from "@/components/operations/cleaning/timeline";
import { hhmm, stepWords } from "@/components/operations/cleaning/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listArrivalReadiness } from "@/features/front-office/readiness-services";
import { loadCleaningPlan, villasInstead, type VillaPlan } from "@/features/operations/cleaning-plan";
import { needsPerson } from "@/features/operations/cleaning-plan-pure";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate } from "@/lib/stay-dates";

/**
 * Every villa that changes hands on the day: when the guest leaves, who cleans
 * it, when it is ready and what to do where the plan does not work out.
 */

export const metadata = { title: "Villa readiness" };
export const dynamic = "force-dynamic";

const PATH = "/dashboard/front-office/readiness";

export default async function FrontOfficeReadinessPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const today = baliDate();
  const asked = askedDay((await searchParams).date);
  // A plan looks forward: there is nothing left to prepare on a past day.
  const day = asked < today ? today : asked;
  const [organizationId, ctx] = await Promise.all([requireOrgId(), getCurrentUserContext()]);
  const [plan, arrivals] = await Promise.all([loadCleaningPlan(organizationId, day), listArrivalReadiness(new Date(`${day}T04:00:00Z`))]);
  const canAssign = hasPermission(ctx, "operations.assign");
  const canOrder = canAssign || hasPermission(ctx, "front_office.write");

  const rank = (v: VillaPlan) => (needsPerson(v.step) ? 0 : 1);
  const at = (v: VillaPlan) => (v.arriving && !v.arriving.here ? v.arriving.at.getTime() : Infinity);
  const villas = plan.villas
    .filter((v) => v.arriving || v.leaving || plan.tasks.some((t) => t.villaId === v.villaId))
    .sort((a, b) => rank(a) - rank(b) || at(a) - at(b) || a.villaCode.localeCompare(b.villaCode));
  const [photos, instead] = await Promise.all([
    getVillaHeroUrls(villas.map((v) => v.villaId)).catch((): Record<string, string> => ({})),
    villasInstead(organizationId, villas.flatMap((v) => (v.step.kind === "closed" && v.arriving ? [v.arriving.bookingId] : []))),
  ]);
  const byBooking = new Map(arrivals.map((a) => [a.bookingId, a]));
  const name = cleanerName(plan);

  const coming = villas.filter((v) => v.arriving);
  const ready = coming.filter((v) => v.step.kind === "ready").length;
  const toSort = villas.filter((v) => needsPerson(v.step)).length;
  const late = plan.slots.filter((s) => s.late > 0).length;
  const busy = plan.slots.filter((s) => s.kind === "doing").length;
  const free = plan.slots.some((s) => s.kind === "proposed");

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/front-office", label: "Front desk" }}
        title="Villa readiness"
        lead={longDay(day)}
        actions={
          <>
            <DayStep path={PATH} day={day} />
            {canOrder && <OrderCleaningButton villas={plan.villas.map((v) => ({ id: v.villaId, code: v.villaCode }))} day={day} today={today} className="btn btn-secondary btn-sm" />}
          </>
        }
      />
      {villas.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No villa changes hands on this day"
          actions={
            <Link href={`${PATH}?date=${shiftDay(day, 1)}`} className="btn btn-primary">
              Look at the next day
            </Link>
          }
        >
          When a guest leaves or arrives, the villa appears here with the cleaner, the hours and what to do if it is not ready in time.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Ready for guests",
              value: `${ready} of ${coming.length}`,
              share: coming.length > 0 ? ready / coming.length : 1,
              sub: coming.length === 0 ? "Nobody arrives" : ready === coming.length ? "Every villa is ready" : `${coming.length - ready} still to prepare`,
            }}
            rest={[
              { label: "Need you", value: toSort, sub: toSort === 0 ? "the plan works out" : "see what to do below", tone: toSort > 0 ? "danger" : undefined },
              { label: "Being cleaned", value: busy, sub: "right now" },
              { label: "Late", value: late, sub: late === 0 ? "every villa in time" : "ready after the guest comes", tone: late > 0 ? "danger" : undefined },
            ]}
          />
          {(plan.slots.length > 0 || plan.finished.length > 0) && (
            <WorkCard title="Cleaners by hour" aside={canOrder && free ? <PlanDayButton day={day} /> : undefined}>
              <CleaningTimeline plan={plan} />
              <TimelineKey plan={plan} />
            </WorkCard>
          )}
          <ul className="stay-panels">
            {villas.map((v) => {
              const words = stepWords(v, name, v.arriving ? instead[v.arriving.bookingId] : undefined);
              const row = v.arriving ? byBooking.get(v.arriving.bookingId) : undefined;
              const repairs = row && row.openMaintenanceTickets > 0 ? row.openMaintenanceTickets : 0;
              const booking = v.arriving ?? v.leaving;
              return (
                <StayPanel
                  key={v.villaId}
                  photo={photos[v.villaId]}
                  villa={v.villaCode}
                  corner={v.arriving ? (v.arriving.here ? "guest is here" : `guest at ${hhmm(v.arriving.at)}`) : undefined}
                  href={booking?.bookingId ? `/dashboard/bookings/${booking.bookingId}` : "/dashboard/operations/housekeeping"}
                  guest={v.arriving?.guest ?? (v.leaving ? `${v.leaving.guest} leaves` : "Cleaning")}
                  meta={
                    v.arriving
                      ? [v.guests > 0 ? `${v.guests} ${v.guests === 1 ? "guest" : "guests"}` : null, row?.bookingCode].filter(Boolean).join(" · ")
                      : v.staying
                        ? "A guest stays in the villa"
                        : "Nobody arrives today"
                  }
                  steps={stepsOf(v, words.short, words.tone)}
                  extra={
                    <>
                      {needsPerson(v.step) && (
                        <div className="advice" data-tone={words.tone}>
                          <b>{words.title}</b>
                          {words.advice}
                        </div>
                      )}
                      {repairs > 0 && (
                        <p className="stay-say">
                          {`${repairs} ${repairs === 1 ? "repair is" : "repairs are"} open in this villa.`} <Link href="/dashboard/operations/maintenance">See repairs</Link>
                        </p>
                      )}
                    </>
                  }
                >
                  {canOrder && <StepAction villa={v} day={day} name={name} canAssign={canAssign} />}
                  {row && v.step.kind === "ready" && day === today && <CheckInButton bookingId={row.bookingId} bookingStatus={row.bookingStatus} />}
                </StayPanel>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function stepsOf(v: VillaPlan, cleaning: string, tone: Step["tone"]): Step[] {
  const cleaned = v.step.kind === "ready";
  return [
    v.leaving?.bookingId
      ? {
          label: "Last guest",
          value: v.leaving.state === "left" ? "Has left" : v.step.kind === "guest_inside" ? "Still inside" : `Leaves at ${hhmm(v.leaving.at)}`,
          tone: v.leaving.state === "left" ? "ok" : v.step.kind === "guest_inside" ? "danger" : "quiet",
        }
      : { label: "Last guest", value: v.staying ? "Stays on" : "Villa is empty", tone: "ok" },
    { label: "Cleaning", value: cleaned ? "Done" : cleaning, tone: cleaned ? "ok" : tone === "ok" ? "warn" : tone },
    { label: "Check", value: cleaned ? "Done" : v.step.kind === "check" ? "Waiting for you" : "After cleaning", tone: cleaned ? "ok" : v.step.kind === "check" ? "warn" : "quiet" },
    v.arriving
      ? { label: "New guest", value: v.arriving.here ? "Checked in" : `Arrives at ${hhmm(v.arriving.at)}`, tone: v.arriving.here ? "ok" : "quiet" }
      : { label: "New guest", value: "Nobody today", tone: "quiet" },
  ];
}
