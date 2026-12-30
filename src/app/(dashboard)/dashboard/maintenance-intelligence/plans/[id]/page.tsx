import Link from "next/link";
import { notFound } from "next/navigation";
import { DateTile, StateDot, WorkCard } from "@/components/dashboard/work-page";
import { FindTimeButton, MakeTaskButton, PauseButton, RemovePlanButton, StartAgainButton, TakeTimeButton } from "@/components/maintenance-intelligence/service-buttons";
import { guestsWord, inDays, kindName, lasts, needsEmpty, whyTime } from "@/components/maintenance-intelligence/words";
import { getMaintenanceTemplateById, getVillaMaintenancePlanById, listSuggestionsForPlan } from "@/features/maintenance-intelligence/services";
import { everySaid, prioritySaid, taskSaid } from "@/features/operations/ops-words";
import { getOperationTaskById } from "@/features/operations/services";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, nightsBetween, stayDay, stayMoment } from "@/lib/stay-dates";
import { HOME, loadService } from "../../_parts";

export const metadata = { title: "Service plan" };
export const dynamic = "force-dynamic";

const hour = (iso: string) => stayMoment(iso).split(", ")[1];

export default async function ServicePlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const plan = await getVillaMaintenancePlanById(id);
  if (!plan) notFound();
  const [all, kind, task, { photos, nameOf, canWrite, canPlan }] = await Promise.all([
    listSuggestionsForPlan(id),
    getMaintenanceTemplateById(plan.templateId),
    plan.lastGeneratedTaskId ? getOperationTaskById(plan.lastGeneratedTaskId) : null,
    loadService(),
  ]);
  const now = new Date().toISOString();
  const times = all.filter((t) => t.status === "suggested" && t.suggestedStart > now);
  const today = baliDate();
  const due = plan.nextDueAt ? baliDate(new Date(plan.nextDueAt)) : today;
  const left = nightsBetween(today, due);
  const works = plan.status === "active";
  const photo = photos[plan.villaId];
  const name = nameOf(plan.villaId, plan.villaCode);
  const best = times[0];

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/operations">Operations</Link>
        <Link href={HOME}>Villa service</Link>
        <span>{plan.planName}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <div className="glass">
            <b>{plan.villaCode}</b>
            <span>{plan.projectName}</span>
          </div>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{plan.planName}</h1>
              <p>
                <StateDot tone={!works ? "quiet" : left < 0 ? "danger" : left === 0 ? "warn" : "ok"}>{works ? inDays(left) : plan.status === "paused" ? "On pause" : "Removed"}</StateDot>
              </p>
            </div>
            <div className="sum">
              <b>{stayDay(due)}</b>
              <span>{left < 0 ? "was the day" : "next visit"}</span>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>Villa</dt>
              <dd>
                <Link href={`/dashboard/villas/${plan.villaId}`}>{name}</Link>
              </dd>
            </div>
            <div>
              <dt>How often</dt>
              <dd>{everySaid(plan.frequency, plan.intervalDays)}</dd>
            </div>
            <div>
              <dt>How long</dt>
              <dd>{lasts(plan.durationMinutes)}</dd>
            </div>
            <div>
              <dt>How important</dt>
              <dd>{prioritySaid(plan.priority)}</dd>
            </div>
          </dl>
          {(canPlan || canWrite) && (
            <div className="acts">
              {works && canPlan && (best ? <TakeTimeButton id={best.id} label={`Take ${stayMoment(best.suggestedStart)}`} main /> : <FindTimeButton planId={id} main />)}
              {works && canPlan && <MakeTaskButton planId={id} day={stayDay(due)} />}
              {!works && canWrite && <StartAgainButton id={id} />}
              {works && canWrite && <PauseButton id={id} />}
              {plan.status !== "archived" && canWrite && <RemovePlanButton id={id} />}
            </div>
          )}
        </div>
      </section>

      <div className="work-pair">
        <WorkCard title="Good times" note="The next two weeks" aside={works && canPlan && times.length > 0 && <FindTimeButton planId={id} again />}>
          {times.length === 0 ? (
            <p className="case-none">{works ? "We look at the bookings of this villa and offer up to five days." : "Start the plan again to look for a time."}</p>
          ) : (
            <ul className="stays swaps">
              {times.map((t, i) => (
                <li key={t.id}>
                  <DateTile iso={baliDate(new Date(t.suggestedStart))} />
                  <div className="who">
                    <b>
                      {hour(t.suggestedStart)} to {hour(t.suggestedEnd)}
                    </b>
                    <small>{whyTime(t.reason)}</small>
                  </div>
                  <span className="acts">{works && canPlan && i > 0 ? <TakeTimeButton id={t.id} label="Take" /> : i === 0 && <StateDot tone="ok">The best one</StateDot>}</span>
                </li>
              ))}
            </ul>
          )}
        </WorkCard>
        <WorkCard title="What is done">
          <ul className="money-lines">
            {kind && (
              <li>
                <b>
                  {kind.name}
                  {kind.description && <small>{kind.description}</small>}
                </b>
                <span>{kindName(kind.category)}</span>
              </li>
            )}
            <li>
              <b>
                {guestsWord(plan)}
                <small>{needsEmpty(plan) ? "The calendar of the villa closes for these hours" : "Tell the guest the evening before"}</small>
              </b>
            </li>
            {plan.lastCompletedAt && (
              <li>
                <b>Done last time</b>
                <span>{stayMoment(plan.lastCompletedAt)}</span>
              </li>
            )}
            <li>
              <b>
                {task ? <Link href={`/dashboard/operations/tasks/${task.id}`}>Last task, {task.taskCode}</Link> : "No task was made yet"}
                {task && <small>{[task.scheduledFor && stayDay(task.scheduledFor), task.assignedToName ?? "nobody is chosen"].filter(Boolean).join(", ")}</small>}
              </b>
              {task && (
                <span>
                  <StateDot tone={taskSaid(task.status).tone}>{taskSaid(task.status).label}</StateDot>
                </span>
              )}
            </li>
          </ul>
        </WorkCard>
      </div>
    </div>
  );
}
