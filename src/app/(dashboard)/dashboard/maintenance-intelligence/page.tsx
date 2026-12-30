import Link from "next/link";
import { DateTile, FigureStrip, StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { AllTasksButton, FindTimeButton, StartAgainButton, TakeTimeButton } from "@/components/maintenance-intelligence/service-buttons";
import { PlanButton } from "@/components/maintenance-intelligence/service-forms";
import { WARNINGS, guestsWord, inDays, lasts, whyTime } from "@/components/maintenance-intelligence/words";
import {
  listMaintenanceRiskEvents,
  listMaintenanceTemplates,
  listOpenSuggestions,
  listVillaMaintenancePlans,
  type VillaMaintenancePlanRow,
} from "@/features/maintenance-intelligence/services";
import { everySaid } from "@/features/operations/ops-words";
import { baliDate, nightsBetween, stayMoment } from "@/lib/stay-dates";
import { HOME, ServiceHead, loadService } from "./_parts";

export const metadata = { title: "Villa service" };
export const dynamic = "force-dynamic";

const CARDS = 6;

export default async function VillaServicePage() {
  const [plans, kinds, times, warnings, { photos, nameOf, places, canWrite, canPlan }] = await Promise.all([
    listVillaMaintenancePlans(),
    listMaintenanceTemplates({ status: "active" }),
    listOpenSuggestions(500),
    listMaintenanceRiskEvents({ status: ["open", "acknowledged"], limit: 500 }),
    loadService(),
  ]);
  const now = new Date().toISOString();
  const today = baliDate();
  const dayOf = (p: VillaMaintenancePlanRow) => (p.nextDueAt ? baliDate(new Date(p.nextDueAt)) : today);
  const left = (p: VillaMaintenancePlanRow) => nightsBetween(today, dayOf(p));
  // The best one comes first.
  const timeOf = (p: VillaMaintenancePlanRow) => times.find((t) => t.planId === p.id && t.suggestedStart > now);
  const on = plans.filter((p) => p.status === "active");
  const due = on.filter((p) => left(p) <= 0);
  const month = on.filter((p) => left(p) > 0 && left(p) <= 30);
  const later = on.filter((p) => left(p) > 30);
  const mine = warnings.filter((w) => WARNINGS[w.riskType]);
  const add = canWrite && <PlanButton villas={places} kinds={kinds} />;

  const row = (p: VillaMaintenancePlanRow) => {
    const days = left(p);
    const time = timeOf(p);
    const works = p.status === "active";
    return (
      <li key={p.id} data-past={!works || undefined}>
        <VillaThumb url={photos[p.villaId]} code={p.villaCode} />
        <div className="who">
          <Link href={`${HOME}/plans/${p.id}`}>{p.planName}</Link>
          <small>{nameOf(p.villaId, p.villaCode)}</small>
        </div>
        <div className="when">
          <b>{everySaid(p.frequency, p.intervalDays)}</b>
          <small>{works && time ? `Good time: ${stayMoment(time.suggestedStart)}` : guestsWord(p)}</small>
        </div>
        <StateDot tone={!works ? "quiet" : days < 0 ? "danger" : days === 0 ? "warn" : "ok"}>{works ? inDays(days) : p.status === "paused" ? "On pause" : "Removed"}</StateDot>
        <div className="menu">{!works && canWrite && <StartAgainButton id={p.id} small />}</div>
      </li>
    );
  };

  return (
    <div className="work">
      <ServiceHead
        on=""
        title="Villa service"
        lead="AC, pumps, wiring, pest control. Each villa has its own plan, and we look for hours when nobody is disturbed."
        actions={
          plans.length > 0 && (
            <>
              {canPlan && due.length > 1 && <AllTasksButton count={due.length} />}
              {add}
            </>
          )
        }
      />
      {plans.length === 0 ? (
        <WorkEmpty photo="villa-pool-2" title="No villa has a plan yet" actions={add}>
          Choose a villa and a kind of service. When the day comes, we find a free hour between the guests.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Time to do", value: due.length, sub: due.length === 0 ? "Nothing is late" : due.some((p) => left(p) < 0) ? `The oldest is ${inDays(left(due[0]!)).toLowerCase()}` : "All of them are for today" }}
            rest={[
              { label: "In the next 30 days", value: month.length, sub: month.length === 1 ? "visit" : "visits" },
              { label: "Villas with a plan", value: new Set(on.map((p) => p.villaId)).size, sub: `of ${places.length}` },
              { label: "Warnings", value: mine.length, sub: <Link href={`${HOME}/risks`}>{mine.length > 0 ? "Look at them" : "All is calm"}</Link>, tone: mine.length > 0 ? "warn" : undefined },
            ]}
          />
          {due.length > 0 && (
            <WorkCard title="Time to do" count={due.length} note="Take a time, and a task appears in the list for the team">
              <ul className="near asks">
                {due.slice(0, CARDS).map((p) => {
                  const time = timeOf(p);
                  return (
                    <li key={p.id}>
                      <div className="pic" style={photos[p.villaId] ? { backgroundImage: `url(${JSON.stringify(photos[p.villaId])})` } : undefined}>
                        <DateTile iso={dayOf(p)} tone={left(p) < 0 ? "danger" : undefined} />
                      </div>
                      <div className="txt">
                        <h3>
                          <Link href={`${HOME}/plans/${p.id}`}>{p.planName}</Link>
                        </h3>
                        <p className="far">{[nameOf(p.villaId, p.villaCode), lasts(p.durationMinutes), guestsWord(p).toLowerCase()].join(", ")}</p>
                        <StateDot tone={left(p) < 0 ? "danger" : "warn"}>{inDays(left(p))}</StateDot>
                        {time && (
                          <p className="pays">
                            <b>{stayMoment(time.suggestedStart)}</b>
                            <span>{whyTime(time.reason)}</span>
                          </p>
                        )}
                        <footer>
                          {canPlan && (time ? <TakeTimeButton id={time.id} label="Take this time" main /> : <FindTimeButton planId={p.id} main />)}
                          <Link href={`${HOME}/plans/${p.id}`} className={canPlan ? "btn btn-ghost" : "btn"}>
                            {time ? "Other times" : "Open"}
                          </Link>
                        </footer>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {due.length > CARDS && <ul className="stays repairs">{due.slice(CARDS).map(row)}</ul>}
            </WorkCard>
          )}
          <WorkCard title="All plans" count={plans.length - Math.min(due.length, CARDS)} aside={<Link href="/dashboard/operations/preventive/calendar?source=plan">See in the calendar</Link>}>
            {[
              { title: "In the next 30 days", rows: month },
              { title: "Later", rows: later },
              { title: "On pause", rows: plans.filter((p) => p.status === "paused") },
            ]
              .filter((g) => g.rows.length > 0)
              .map((g) => (
                <section key={g.title} className="work-group">
                  <h3>
                    {g.title} <span>{g.rows.length}</span>
                  </h3>
                  <ul className="stays repairs">{g.rows.map(row)}</ul>
                </section>
              ))}
            {plans.some((p) => p.status === "archived") && (
              <details className="work-group">
                <summary>
                  Removed <span>{plans.filter((p) => p.status === "archived").length}</span>
                </summary>
                <ul className="stays repairs">{plans.filter((p) => p.status === "archived").map(row)}</ul>
              </details>
            )}
            {plans.length === due.length && <p className="case-none">Every plan is due now.</p>}
          </WorkCard>
        </>
      )}
    </div>
  );
}
