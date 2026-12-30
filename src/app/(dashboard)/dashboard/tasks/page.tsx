import Link from "next/link";
import { DateTile, FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { DoneButton, NewTaskButton } from "@/components/crm-tasks/new-task-button";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { listAssignableUsers, listMyOpenTasks, listOrgDueTasks } from "@/features/crm-tasks/services";
import { subjectHref, subjectTypeLabel, type CrmTaskView } from "@/features/crm-tasks/types";
import { listOwners } from "@/features/owners/services";
import { baliDate, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "My tasks" };
export const dynamic = "force-dynamic";

function Tasks({ tasks, canManage, owners, whose }: { tasks: CrmTaskView[]; canManage: boolean; owners: Map<string, string>; whose?: boolean }) {
  return (
    <ul className="stays alarms papers">
      {tasks.map((t) => {
        const href = subjectHref(t.subjectType, t.subjectId);
        const about = owners.get(t.subjectId) ?? subjectTypeLabel(t.subjectType);
        return (
          <li key={t.id}>
            {t.dueAt ? <DateTile iso={baliDate(new Date(t.dueAt))} tone={t.overdue ? "danger" : undefined} /> : <span className="desk-date" aria-hidden />}
            <div className="who">
              <b>{t.title}</b>
              <small>{t.dueAt ? `By ${stayMoment(t.dueAt)}` : "No date"}</small>
            </div>
            <div className="said">
              {href ? <Link href={href}>{about}</Link> : about}
              <small>{[whose && (t.assigneeName ?? "Nobody yet"), t.body].filter(Boolean).join(". ")}</small>
            </div>
            <StateDot tone={t.overdue ? "danger" : t.dueToday ? "warn" : "quiet"}>{t.overdue ? "Late" : t.priority === "high" ? "Urgent" : t.dueToday ? "Today" : "Ahead"}</StateDot>
            <div className="acts">{canManage && <DoneButton id={t.id} />}</div>
          </li>
        );
      })}
    </ul>
  );
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const ctx = await getCurrentUserContext();
  const canManage = hasPermission(ctx, "crm_tasks.write");
  if (!hasPermission(ctx, "crm_tasks.read") && ctx.mode !== "demo") {
    return <Forbidden title="Only for the team" reason="Your role does not include these tasks." homeHref="/dashboard" homeLabel="Home" />;
  }
  const team = (await searchParams).show === "team";
  const [mine, teamDue, owners, people] = await Promise.all([listMyOpenTasks(), listOrgDueTasks(100), canManage ? listOwners() : [], canManage ? listAssignableUsers() : []]);
  const names = new Map(owners.map((o) => [o.id, o.displayName]));
  const groups: [string, CrmTaskView[]][] = [
    ["Late", mine.overdue],
    ["Today", mine.today],
    ["Ahead", mine.upcoming],
  ];
  const add = canManage && <NewTaskButton owners={owners.map((o) => ({ id: o.id, name: o.displayName }))} assignableUsers={people} />;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard", label: "Home" }} title={team ? "Tasks of the team" : "My tasks"} lead="Calls, letters and promises to owners. Cleaning and repairs have their own page in Operations." actions={add} />
      <nav className="work-seg site-seg" aria-label="Whose tasks">
        <Link href="/dashboard/tasks" aria-current={team ? undefined : "page"}>
          Mine
        </Link>
        <Link href="/dashboard/tasks?show=team" aria-current={team ? "page" : undefined}>
          The team today
        </Link>
      </nav>
      {team ? (
        teamDue.length === 0 ? (
          <WorkEmpty photo="villa-hillside" title="Nothing for today">
            Late tasks of everybody and those for today appear here.
          </WorkEmpty>
        ) : (
          <WorkCard title="For today and late" count={teamDue.length}>
            <Tasks tasks={teamDue} canManage={canManage} owners={names} whose />
          </WorkCard>
        )
      ) : mine.total === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="You have no tasks">
          Add one here or on the page of an owner, and we remind you in time.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "To do today", value: mine.today.length + mine.overdue.length, sub: `${mine.total} in all` }}
            rest={[
              { label: "Late", value: mine.overdue.length, tone: mine.overdue.length ? "danger" : undefined },
              { label: "Ahead", value: mine.upcoming.length },
              { label: "The team today", value: teamDue.length },
            ]}
          />
          {groups.map(
            ([title, tasks]) =>
              tasks.length > 0 && (
                <WorkCard key={title} title={title} count={tasks.length}>
                  <Tasks tasks={tasks} canManage={canManage} owners={names} />
                </WorkCard>
              ),
          )}
        </>
      )}
    </div>
  );
}
