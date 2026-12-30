import Link from "next/link";
import { DateTile, StateDot, VillaThumb, WorkCard, WorkEmpty, WorkLinks, type Tone } from "@/components/dashboard/work-page";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { CleaningTimeline, TimelineKey } from "@/components/operations/cleaning/timeline";
import { getLatestOperationsSummary } from "@/features/ai/operations-copilot/service";
import { requireOrgId } from "@/features/auth/require-org";
import { groupRepairs, isRepairDone, repairDeadline } from "@/features/maintenance/repair-words";
import { compareByUrgency } from "@/features/maintenance/triage-pure";
import { loadCleaningPlan } from "@/features/operations/cleaning-plan";
import { getVillaStatusBoard, type VillaState } from "@/features/operations/operations-cabinet-queries";
import { everySaid, requestSaid } from "@/features/operations/ops-words";
import { listMaintenanceTickets, listOperationTasks, listPreventiveSchedules, listServiceRequests } from "@/features/operations/services";
import { isTaskDone, taskGroup } from "@/features/operations/task-groups";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { mapPoolAll } from "@/lib/db/map-pool";
import { humanize } from "@/lib/display";
import { baliToday } from "@/lib/greeting";
import { baliDate, nightsBetween, stayMoment } from "@/lib/stay-dates";

/** Operations today: what is late, who cleans what, what guests wait for, and the state of every villa. */

export const metadata = { title: "Operations" };
export const dynamic = "force-dynamic";

const VILLA: Record<VillaState, { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "ok" },
  occupied: { label: "Guest inside", tone: "quiet" },
  cleaning: { label: "Being cleaned", tone: "warn" },
  inspection: { label: "Being checked", tone: "warn" },
  checkout_pending: { label: "Guest leaves", tone: "warn" },
  maintenance: { label: "Under repair", tone: "danger" },
  owner_stay: { label: "Owner inside", tone: "quiet" },
  ooo: { label: "Closed", tone: "danger" },
};

export default async function OperationsPage() {
  const now = new Date();
  const today = baliDate(now);
  const organizationId = await requireOrgId();
  const [plan, tickets, requests, tasks, schedules, villas, copilot] = await mapPoolAll([
    () => loadCleaningPlan(organizationId, today, now),
    () => listMaintenanceTickets({ limit: 200, organizationId }),
    () => listServiceRequests({ limit: 200, organizationId }),
    () => listOperationTasks({ scheduledOnOrBefore: today, limit: 200 }),
    () => listPreventiveSchedules({ status: "active", limit: 200 }),
    () => getVillaStatusBoard(),
    () => getLatestOperationsSummary().catch(() => null),
  ] as const, 4);

  const repairs = groupRepairs(tickets.sort((a, b) => compareByUrgency(a, b, now.getTime())), now)
    .flatMap((g) => g.tickets)
    .filter((t) => !isRepairDone(t.status));
  const late = repairs.filter((t) => repairDeadline(t, now)?.late).length;
  const asked = requests
    .filter((r) => r.status !== "completed" && r.status !== "cancelled")
    .sort((a, b) => Number(b.status === "new") - Number(a.status === "new"));
  const fresh = asked.filter((r) => r.status === "new").length;
  const todays = tasks.filter((t) => taskGroup(t, today) === "today");
  const done = todays.filter((t) => isTaskDone(t.status)).length;
  const toCheck = tasks.filter((t) => t.status === "needs_review").length;
  const days = (iso: string) => (iso < today ? -nightsBetween(iso, today) : nightsBetween(today, iso));
  const care = schedules.filter((s) => days(s.nextDueOn) <= 30).sort((a, b) => a.nextDueOn.localeCompare(b.nextDueOn));
  const ready = villas.filter((v) => v.state === "ready").length;
  const attention = late + fresh + toCheck;
  const photos = await getVillaHeroUrls([
    ...new Set([...villas.map((v) => v.villaId), ...repairs.flatMap((t) => t.villaId ?? []), ...asked.flatMap((r) => r.villaId ?? [])]),
  ]).catch((): Record<string, string> => ({}));
  const advice = copilot?.recommendedActions?.slice(0, 3) ?? [];

  return (
    <div className="role-home work">
      <PortalHeading
        photo="villa-courtyard"
        title="Operations"
        lead={`${baliToday()}. ${attention === 0 ? "Nothing waits for you." : `${attention} ${attention === 1 ? "thing needs" : "things need"} your attention.`}`}
        actions={
          <>
            <Link href="/dashboard/operations/maintenance/new" className="btn btn-primary">
              New repair
            </Link>
            <Link href="/dashboard/operations/tasks/new" className="btn btn-secondary">
              New task
            </Link>
            <a href="/dashboard/operations/brief" className="btn btn-secondary" download>
              Brief for the team
            </a>
          </>
        }
      >
        {villas.length > 0 && (
          <>
            <GlassStat label="Tasks today" value={`${done} of ${todays.length}`} sub={todays.length === 0 ? "nothing planned" : toCheck > 0 ? `${toCheck} to check` : "done"} />
            <GlassStat label="Open repairs" value={repairs.length} sub={late > 0 ? `${late} past the deadline` : "all in time"} />
            <GlassStat label="Guest requests" value={asked.length} sub={fresh > 0 ? `${fresh} not answered` : "all answered"} />
            <GlassStat label="Villas ready" value={ready} sub={`of ${villas.length}`} />
          </>
        )}
      </PortalHeading>

      {villas.length === 0 && (
        <WorkEmpty
          title="Add the first villa"
          actions={
            <Link href="/dashboard/villas/new" className="btn btn-primary">
              Add a villa
            </Link>
          }
        >
          Cleaning, repairs and guest requests appear here as soon as there is a villa.
        </WorkEmpty>
      )}

      {(plan.slots.length > 0 || plan.finished.length > 0) && (
        <WorkCard title="Cleaning today" aside={<Link href="/dashboard/operations/housekeeping">Plan the day</Link>}>
          <CleaningTimeline plan={plan} />
          <TimelineKey plan={plan} />
        </WorkCard>
      )}

      {(repairs.length > 0 || asked.length > 0) && (
        <div className="work-pair" data-single={repairs.length === 0 || asked.length === 0 ? "" : undefined}>
          {repairs.length > 0 && (
            <WorkCard title="Repairs" count={repairs.length} aside={<Link href="/dashboard/operations/maintenance">All repairs</Link>}>
              <ul className="stays brief">
                {repairs.slice(0, 5).map((t) => {
                  const due = repairDeadline(t, now);
                  return (
                    <li key={t.id}>
                      <VillaThumb url={t.villaId ? photos[t.villaId] : undefined} code={t.villaCode} />
                      <div className="who">
                        <Link href={`/dashboard/operations/maintenance/${t.id}`}>{t.title}</Link>
                        <small>{[t.villaCode, humanize(t.issueCategory)].filter(Boolean).join(", ")}</small>
                      </div>
                      <StateDot tone={due?.late ? "danger" : "ok"}>{due?.label ?? "In time"}</StateDot>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
          {asked.length > 0 && (
            <WorkCard title="Guests ask" count={asked.length} aside={<Link href="/dashboard/operations/service-requests">All requests</Link>}>
              <ul className="stays brief">
                {asked.slice(0, 5).map((r) => {
                  const state = requestSaid(r.status);
                  return (
                    <li key={r.id}>
                      <VillaThumb url={r.villaId ? photos[r.villaId] : undefined} code={r.villaCode} />
                      <div className="who">
                        <Link href={`/dashboard/operations/service-requests/${r.id}`}>{r.title}</Link>
                        <small>{[r.villaCode, r.preferredTime ? stayMoment(r.preferredTime) : "any time"].filter(Boolean).join(", ")}</small>
                      </div>
                      <StateDot tone={state.tone}>{state.label}</StateDot>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
        </div>
      )}

      {villas.length > 0 && (
        <WorkCard title="Villas now" count={villas.length} aside={<Link href="/dashboard/operations/turnovers">Turnover board</Link>}>
          <ul className="villas-now">
            {villas.map((v) => {
              const photo = photos[v.villaId];
              return (
                <li key={v.villaId}>
                  <Link href={`/dashboard/villas/${v.villaId}`} style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
                    <span data-tone={VILLA[v.state].tone}>
                      <b>{v.villaCode}</b>
                      {VILLA[v.state].label}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}

      {(care.length > 0 || advice.length > 0) && (
        <div className="work-pair" data-single={care.length === 0 || advice.length === 0 ? "" : undefined}>
          {care.length > 0 && (
            <WorkCard title="Planned care" note="In the next 30 days" aside={<Link href="/dashboard/operations/preventive">All plans</Link>}>
              <ul className="stays brief">
                {care.slice(0, 5).map((s) => {
                  const left = days(s.nextDueOn);
                  return (
                    <li key={s.id}>
                      <DateTile iso={s.nextDueOn} tone={left <= 0 ? "danger" : undefined} />
                      <div className="who">
                        <b>{s.name}</b>
                        <small>{[s.villaCode ?? s.projectName, everySaid(s.frequency, s.intervalDays).toLowerCase()].filter(Boolean).join(", ")}</small>
                      </div>
                      <StateDot tone={left < 0 ? "danger" : left === 0 ? "warn" : "ok"}>
                        {left < 0 ? `${-left} ${left === -1 ? "day" : "days"} late` : left === 0 ? "Today" : left === 1 ? "Tomorrow" : `In ${left} days`}
                      </StateDot>
                    </li>
                  );
                })}
              </ul>
            </WorkCard>
          )}
          {advice.length > 0 && (
            <WorkCard title="From the assistant" aside={<Link href="/dashboard/ai/operations">The whole note</Link>}>
              <ul className="work-notes">
                {advice.map((a) => (
                  <li key={a.title}>
                    <h3>{a.title}</h3>
                    {a.detail && <p>{a.detail}</p>}
                  </li>
                ))}
              </ul>
            </WorkCard>
          )}
        </div>
      )}

      <WorkLinks
        label="More in operations"
        links={[
          { href: "/dashboard/operations/inspections", label: "Villa checks" },
          { href: "/dashboard/operations/damage-reports", label: "Damage" },
          { href: "/dashboard/operations/checklists", label: "Checklists" },
          { href: "/dashboard/operations/linen", label: "Linen" },
        ]}
      />
    </div>
  );
}
