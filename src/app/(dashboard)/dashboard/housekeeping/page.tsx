import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkLinks } from "@/components/dashboard/work-page";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { PhotoEvidenceGrid, type PhotoEvidenceItem } from "@/components/award";
import { TaskCard } from "@/components/operations/task-card";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { listOperationTasks } from "@/features/operations/services";
import { groupTasks, isTaskDone, taskGroup } from "@/features/operations/task-groups";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { loadOperationTaskPhotos } from "@/lib/development/server/operations/task-photo-queries";
import { loadHousekeepingSchedulerOutputs } from "@/lib/development/server/ai/housekeeping-scheduler-queries";
import { isAgentEnabledForCurrentOrg } from "@/features/ai-agents/is-agent-enabled-for-org";
import { baliGreeting, baliToday } from "@/lib/greeting";
import { baliDate, stayMoment } from "@/lib/stay-dates";

/**
 * Cleaning at a glance: today's villas, who cleans them, the days around
 * today and the photos the team sent. The full list with filters is at
 * /dashboard/operations/housekeeping.
 */

export const metadata = { title: "Housekeeping" };
export const dynamic = "force-dynamic";

const LIST = "/dashboard/operations/housekeeping";
const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

export default async function HousekeepingCabinetPage() {
  const today = baliDate();
  const [me, tasks, schedulerEnabled] = await Promise.all([
    getCurrentAppUser().catch(() => null),
    listOperationTasks({ category: "housekeeping", limit: 200 }),
    isAgentEnabledForCurrentOrg("housekeeping_scheduler").catch(() => false),
  ]);

  const byGroup = groupTasks(tasks, today);
  const late = byGroup.find((g) => g.id === "late")?.tasks ?? [];
  const todays = byGroup.find((g) => g.id === "today")?.tasks ?? [];
  const work = [...late, ...todays];
  const done = todays.filter((t) => isTaskDone(t.status)).length;
  const running = tasks.filter((t) => t.status === "in_progress").length;
  const toCheck = tasks.filter((t) => t.status === "needs_review").length;
  const tomorrow = tasks.filter((t) => taskGroup(t, today) === "tomorrow").length;

  // Three days back, today, three days on.
  const week = Array.from({ length: 7 }, (_, i) => {
    const iso = shift(today, i - 3);
    const of = tasks.filter((t) => t.scheduledFor?.slice(0, 10) === iso && t.status !== "cancelled");
    return { iso, all: of.length, done: of.filter((t) => isTaskDone(t.status)).length };
  });
  const busiest = Math.max(1, ...week.map((d) => d.all));

  // Who has how much of today's work.
  const team = new Map<string, { all: number; done: number }>();
  for (const t of work) {
    const name = t.assignedToName ?? "Nobody yet";
    const row = team.get(name) ?? { all: 0, done: 0 };
    team.set(name, { all: row.all + 1, done: row.done + (isTaskDone(t.status) ? 1 : 0) });
  }

  const todayTaskIds = todays.map((t) => t.id);
  const [photos, evidence, plans] = await Promise.all([
    getVillaHeroUrls([...new Set(work.flatMap((t) => (t.villaId ? [t.villaId] : [])))]).catch((): Record<string, string> => ({})),
    loadOperationTaskPhotos(todayTaskIds, 12).catch((): PhotoEvidenceItem[] => []),
    schedulerEnabled ? loadHousekeepingSchedulerOutputs({ limit: 3 }).catch(() => []) : [],
  ]);
  const firstName = me?.fullName?.trim().split(/\s+/)[0];

  return (
    <div className="role-home work">
      <PortalHeading
        photo="villa-courtyard"
        title={firstName ? `${baliGreeting()}, ${firstName}` : baliGreeting()}
        lead={`${baliToday()}. Cleaning in all villas.`}
        actions={
          <>
            <Link href="/dashboard/operations/tasks/new?category=housekeeping" className="btn btn-primary">
              New cleaning
            </Link>
            <Link href="/dashboard/operations/turnovers" className="btn btn-secondary">
              Turnover board
            </Link>
          </>
        }
      >
        {tasks.length > 0 && (
          <>
            <Link href={`${LIST}?status=in_progress`}>
              <GlassStat label="In progress" value={running} />
            </Link>
            <Link href={`${LIST}?status=needs_review`}>
              <GlassStat label="To check" value={toCheck} />
            </Link>
            <Link href={LIST}>
              <GlassStat label="Tomorrow" value={tomorrow} />
            </Link>
          </>
        )}
      </PortalHeading>

      {tasks.length === 0 ? (
        <WorkEmpty
          photo="villa-pool-2"
          title="No cleaning planned yet"
          actions={
            <>
              <Link href="/dashboard/operations/tasks/new?category=housekeeping" className="btn btn-primary">
                Plan a cleaning
              </Link>
              <Link href="/dashboard/operations/turnovers" className="btn btn-secondary">
                Turnover board
              </Link>
            </>
          }
        >
          Plan the first cleaning by hand, or open the turnover board: it lists every villa a guest leaves today. Cleaners then see their work on the phone and send photos when they finish.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Done today",
              value: `${done} of ${todays.length}`,
              share: todays.length > 0 ? done / todays.length : 0,
              sub: todays.length === 0 ? "Nothing planned for today" : done === todays.length ? "All of today's cleaning is finished" : `${todays.length - done} still to finish`,
            }}
          >
            <ol className="work-week" aria-label="Cleaning by day">
              {week.map((d) => (
                <li key={d.iso} data-today={d.iso === today ? "" : undefined}>
                  <span className="col" aria-hidden>
                    <i style={{ height: `${(d.all / busiest) * 100}%` }}>
                      <u style={{ height: d.all > 0 ? `${(d.done / d.all) * 100}%` : 0 }} />
                    </i>
                  </span>
                  <b>{d.all}</b>
                  <small>{d.iso === today ? "Today" : weekday(d.iso)}</small>
                </li>
              ))}
            </ol>
          </FigureStrip>

          <div className="work-main">
            <WorkCard title="Today" count={work.length} aside={<Link href={LIST}>All cleaning tasks</Link>}>
              {work.length === 0 ? (
                <p className="empty-note">Nothing is planned for today.</p>
              ) : (
                <ul className="stays tasks">
                  {work.slice(0, 10).map((t) => (
                    <TaskCard key={t.id} task={t} href={`${LIST}/${t.id}`} photo={t.villaId ? photos[t.villaId] : undefined} showDay={t.scheduledFor?.slice(0, 10) !== today} />
                  ))}
                </ul>
              )}
            </WorkCard>
            {team.size > 0 && (
              <WorkCard title="Who does what">
                <ul className="work-team">
                  {[...team].map(([name, w]) => (
                    <li key={name} data-empty={name === "Nobody yet" ? "" : undefined}>
                      <span>{name}</span>
                      <b>
                        {w.done} of {w.all}
                      </b>
                      <i aria-hidden>
                        {Array.from({ length: w.all }, (_, i) => (
                          <u key={i} data-on={i < w.done ? "" : undefined} />
                        ))}
                      </i>
                    </li>
                  ))}
                </ul>
              </WorkCard>
            )}
          </div>

          {evidence.length > 0 && (
            <WorkCard title="Photos from the villas today" count={evidence.length}>
              <PhotoEvidenceGrid items={evidence} className="border-0 shadow-none rounded-none" />
            </WorkCard>
          )}
        </>
      )}

      {plans.length > 0 && (
        <WorkCard title="Suggested plan for tomorrow" aside={<Link href="/dashboard/ai">All notes</Link>}>
          <ul className="work-notes">
            {plans.map((o) => (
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
        label="More for cleaning"
        links={[
          { href: "/dashboard/operations", label: "All operations" },
          { href: "/dashboard/front-office", label: "Front desk" },
          { href: "/dashboard/villas", label: "Villas" },
          { href: "/dashboard/settings/ai-agents/housekeeping_scheduler", label: "Cleaning planner" },
        ]}
      />
    </div>
  );
}
