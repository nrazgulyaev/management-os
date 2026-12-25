import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, WorkEmpty, WorkLinks, type Tone } from "@/components/dashboard/work-page";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import {
  listArrivals,
  listDepartures,
  listInHouseGuests,
  listCheckinCheckoutRequests,
} from "@/features/front-office/services";
import { OrderCleaningButton, PlanDayButton } from "@/components/operations/cleaning/buttons";
import { cleanerName, PrepareVillas, villasToSort } from "@/components/operations/cleaning/prepare";
import { CleaningTimeline, TimelineKey } from "@/components/operations/cleaning/timeline";
import { hhmm, stepWords } from "@/components/operations/cleaning/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { loadCleaningPlan, villasInstead, type CleaningPlan } from "@/features/operations/cleaning-plan";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { loadFrontOfficeCopilotOutputs } from "@/lib/development/server/ai/front-office-copilot-queries";
import { isAgentEnabledForCurrentOrg } from "@/features/ai-agents/is-agent-enabled-for-org";
import { mapPoolAll } from "@/lib/db/map-pool";
import { baliToday } from "@/lib/greeting";
import { baliDate, nightsBetween, stayDay, stayMoment } from "@/lib/stay-dates";

/**
 * Front desk today: who arrives, who stays, who leaves, and what stands in
 * the way. The lists behind it open the full arrivals, in-house and
 * departures pages.
 */

export const metadata = { title: "Front office" };
export const dynamic = "force-dynamic";

export default async function FrontOfficeTodayPage() {
  const now = new Date();
  const today = baliDate(now);

  const [arrivals, departures, inHouse, openRequests, copilotEnabled, plan, ctx] = await mapPoolAll([
    () => listArrivals(now, { includeCheckedIn: true }),
    () => listDepartures(now, { desk: true }),
    () => listInHouseGuests(now),
    () => listCheckinCheckoutRequests({ status: "requested", limit: 50 }),
    () => isAgentEnabledForCurrentOrg("front_office_copilot").catch(() => false),
    async (): Promise<CleaningPlan> => loadCleaningPlan(await requireOrgId(), today, now),
    () => getCurrentUserContext(),
  ] as const, 4);
  const notes = copilotEnabled ? await loadFrontOfficeCopilotOutputs({ limit: 3 }).catch(() => []) : [];
  const canAssign = hasPermission(ctx, "operations.assign");
  const canOrder = canAssign || hasPermission(ctx, "front_office.write");
  const toSort = villasToSort(plan);
  const instead = await requireOrgId().then((org) => villasInstead(org, toSort.flatMap((v) => (v.step.kind === "closed" && v.arriving ? [v.arriving.bookingId] : []))));
  const photos = await getVillaHeroUrls([...new Set([...arrivals, ...departures, ...inHouse, ...toSort].map((r) => r.villaId))]).catch(
    (): Record<string, string> => ({}),
  );
  const villa = new Map(plan.villas.map((v) => [v.villaId, v]));
  const name = cleanerName(plan);

  const toCome = arrivals.filter((a) => a.bookingStatus !== "checked_in");
  const ready = arrivals.filter((a) => a.bookingStatus === "checked_in" || villa.get(a.villaId)?.step.kind === "ready").length;
  const left = departures.filter((d) => d.bookingStatus === "checked_out").length;
  const sameDay = departures.filter((d) => d.nextArrivalBookingId).length;
  const attention =
    toSort.length +
    arrivals.filter((a) => a.hasOpenServiceRequest).length +
    inHouse.filter((r) => r.openMaintenanceTickets > 0 || r.openServiceRequests > 0).length;
  const quiet = arrivals.length + departures.length + inHouse.length === 0;

  return (
    <div className="role-home work">
      <PortalHeading
        photo="villa-pool"
        title="Front desk"
        lead={`${baliToday()}. ${attention === 0 ? "Nothing stands in the way." : `${attention} ${attention === 1 ? "thing needs" : "things need"} your attention.`}`}
        actions={
          <>
            <Link href="/dashboard/bookings/new" className="btn btn-primary">
              Walk-in guest
            </Link>
            <Link href="/dashboard/front-office/requests" className="btn btn-secondary">
              {openRequests.length > 0 ? `Guest requests, ${openRequests.length} new` : "Guest requests"}
            </Link>
          </>
        }
      >
        {!quiet && (
          <>
            <GlassStat label="Arriving" value={arrivals.length} sub={arrivals.length > 0 ? `${ready} ${ready === 1 ? "villa" : "villas"} ready` : "nobody today"} />
            <GlassStat label="In the house" value={inHouse.length} sub={inHouse.length === 1 ? "stay" : "stays"} />
            <GlassStat label="Leaving" value={departures.length} sub={departures.length > 0 ? `${left} checked out` : "nobody today"} />
            {sameDay > 0 && <GlassStat label="To turn around" value={sameDay} sub="new guest the same day" />}
          </>
        )}
      </PortalHeading>

      {quiet && (
        <WorkEmpty
          title="A quiet day at the desk"
          actions={
            <>
              <Link href="/dashboard/bookings/calendar" className="btn btn-primary">
                Open the calendar
              </Link>
              <Link href="/dashboard/bookings/new" className="btn btn-secondary">
                Add a booking
              </Link>
            </>
          }
        >
          Nobody arrives, stays or leaves today. On a busy day this page shows every guest with a photo of the villa and what is still to do for them.
        </WorkEmpty>
      )}

      {toSort.length > 0 && (
        <WorkCard title="Villas that need you" count={toSort.length} aside={<Link href="/dashboard/front-office/readiness">All villas of the day</Link>}>
          <PrepareVillas plan={plan} villas={toSort.slice(0, 3)} photos={photos} instead={instead} canAssign={canAssign} />
        </WorkCard>
      )}

      {arrivals.length > 0 && (
        <section className="desk-card" data-list="arrivals">
          <div className="desk-head">
            <h2>Arriving today</h2>
            <span className="n">{arrivals.length}</span>
            <Link href="/dashboard/front-office/arrivals">{toCome.length > 0 ? "Check guests in" : "Open arrivals"}</Link>
          </div>
          <ul>
            {arrivals.slice(0, 8).map((a) => {
              const here = a.bookingStatus === "checked_in";
              const v = villa.get(a.villaId);
              const step = v && stepWords(v, name);
              const state = here || !step ? { tone: "ok" as const, words: "Checked in" } : { tone: step.tone, words: step.short };
              const photo = photos[a.villaId];
              return (
                <li key={a.bookingId} className="stay-card">
                  <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
                    {a.isVip && <span className="vip">VIP</span>}
                    <span className="glass">
                      <b>{a.villaCode ?? "Villa"}</b>
                      {a.guestsCount > 0 && <span>{`${a.guestsCount} ${a.guestsCount === 1 ? "guest" : "guests"}`}</span>}
                    </span>
                  </div>
                  <div className="body">
                    <h3>
                      <Link href={`/dashboard/bookings/${a.bookingId}`}>{a.guestDisplay}</Link>
                    </h3>
                    {!here && v?.arriving && <p>{`Arrives at ${hhmm(v.arriving.at)}`}</p>}
                    <div className="clean">
                      <StateDot tone={state.tone}>{state.words}</StateDot>
                      {a.hasOpenServiceRequest && <StateDot tone="warn">Open request</StateDot>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(plan.slots.length > 0 || plan.finished.length > 0) && (
        <WorkCard
          title="Cleaning today"
          aside={
            canOrder && (
              <>
                <OrderCleaningButton villas={plan.villas.map((v) => ({ id: v.villaId, code: v.villaCode }))} day={today} today={today} />
                {plan.slots.some((s) => s.kind === "proposed") && <PlanDayButton day={today} />}
              </>
            )
          }
        >
          <CleaningTimeline plan={plan} />
          <TimelineKey plan={plan} />
        </WorkCard>
      )}

      {(inHouse.length > 0 || departures.length > 0) && (
        <div className="work-pair" data-single={inHouse.length === 0 || departures.length === 0 ? "" : undefined}>
          {departures.length > 0 && (
            <WorkCard title="Leaving today" count={departures.length} aside={<Link href="/dashboard/front-office/departures">Check guests out</Link>}>
              <ul className="stays brief">
                {departures.slice(0, 8).map((d) => {
                  const gone = d.bookingStatus === "checked_out";
                  const late = d.checkOutDate < today;
                  return (
                    <li key={d.bookingId}>
                      <VillaThumb url={photos[d.villaId]} code={d.villaCode} />
                      <div className="who">
                        <Link href={`/dashboard/bookings/${d.bookingId}`}>{d.guestDisplay}</Link>
                        <small>
                          {[
                            d.villaCode,
                            !gone && d.expectedCheckoutAt ? `leaves ${stayMoment(d.expectedCheckoutAt)}` : null,
                            d.nextArrivalBookingId ? "new guest today" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                      <StateDot tone={gone ? "ok" : late ? "danger" : "warn"}>{gone ? "Checked out" : late ? `Due ${stayDay(d.checkOutDate)}` : "Still here"}</StateDot>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
          {inHouse.length > 0 && (
            <WorkCard title="In the house" count={inHouse.length} aside={<Link href="/dashboard/front-office/in-house">All stays</Link>}>
              <ul className="stays brief">
                {inHouse.slice(0, 8).map((r) => {
                  const total = Math.max(1, nightsBetween(r.checkInDate, r.checkOutDate));
                  const night = Math.min(total, nightsBetween(r.checkInDate, today) + 1);
                  const [tone, words]: [Tone, string] =
                    r.openMaintenanceTickets > 0 ? ["danger", "Repair open"] : r.openServiceRequests > 0 ? ["warn", "Request open"] : ["ok", `Until ${stayDay(r.checkOutDate)}`];
                  return (
                    <li key={r.bookingId}>
                      <VillaThumb url={photos[r.villaId]} code={r.villaCode} />
                      <div className="who">
                        <Link href={`/dashboard/bookings/${r.bookingId}`}>{r.guestDisplay}</Link>
                        <span className="run">
                          {r.villaCode}
                          <i aria-hidden>
                            <u style={{ width: `${(night / total) * 100}%` }} />
                          </i>
                          night {night} of {total}
                        </span>
                      </div>
                      <StateDot tone={tone}>{words}</StateDot>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
        </div>
      )}

      {notes.length > 0 && (
        <WorkCard title="From the assistant" aside={<Link href="/dashboard/ai">All notes</Link>}>
          <ul className="work-notes">
            {notes.map((o) => (
              <li key={o.id}>
                <h3>{o.title}</h3>
                <p>{o.summary}</p>
                <small>{stayMoment(o.createdAt)}</small>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      <WorkLinks
        label="More for the front desk"
        links={[
          { href: "/dashboard/front-office/readiness", label: "Villa readiness" },
          { href: "/dashboard/front-office/watch", label: "VIP, visa and turnover alerts" },
          { href: "/dashboard/operations", label: "Operations today" },
          { href: "/dashboard/settings/ai-agents/front_office_copilot", label: "Front desk assistant" },
        ]}
      />
    </div>
  );
}
