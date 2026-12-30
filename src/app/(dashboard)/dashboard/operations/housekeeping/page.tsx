import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { TaskCard } from "@/components/operations/task-card";
import { CleanerPicker, OrderCleaningButton, PlanDayButton } from "@/components/operations/cleaning/buttons";
import { CleaningTimeline, TimelineKey } from "@/components/operations/cleaning/timeline";
import { loadCleaningPlan } from "@/features/operations/cleaning-plan";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { shiftDay } from "@/components/front-office/stay-parts";
import { TaskAddButton } from "@/components/operations/task-add-button";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import {
  listChecklistTemplates,
  listOperationTasks,
} from "@/features/operations/services";
import { groupTasks, isTaskDone, taskGroup } from "@/features/operations/task-groups";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listAppUsers } from "@/features/auth/users-service";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { NoItemsYet } from "@/components/ui/primitives";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Operations · Housekeeping" };
export const dynamic = "force-dynamic";

/** What the tabs show; the address carries the first word. */
const TABS: { key: string; label: string; statuses: string[] }[] = [
  { key: "todo", label: "Not started", statuses: ["open", "scheduled", "blocked"] },
  { key: "in_progress", label: "In progress", statuses: ["in_progress"] },
  { key: "needs_review", label: "To check", statuses: ["needs_review"] },
  { key: "done", label: "Done", statuses: ["completed", "approved"] },
];

export default async function HousekeepingPage({ searchParams }: { searchParams: Promise<{ status?: string; day?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === sp.status);
  const [tasks, villas, projects, users, templates] = await Promise.all([
    listOperationTasks({ category: "housekeeping", limit: 200 }),
    listVillas(),
    listProjects(),
    listAppUsers(),
    listChecklistTemplates(),
  ]);
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const userOpts = users.map((u) => ({ id: u.id, label: `${u.fullName} · ${u.email}` }));
  const templateOpts = templates.map((t) => ({ id: t.id, label: t.name }));

  const today = baliDate();
  const tomorrow = shiftDay(today, 1);
  const planDay = sp.day === "tomorrow" ? tomorrow : today;
  const [plan, ctx] = await Promise.all([requireOrgId().then((org) => loadCleaningPlan(org, planDay)), getCurrentUserContext()]);
  const canAssign = hasPermission(ctx, "operations.assign");
  const todays = tasks.filter((t) => taskGroup(t, today) === "today");
  const done = todays.filter((t) => isTaskDone(t.status)).length;
  const late = tasks.filter((t) => taskGroup(t, today) === "late").length;
  const toCheck = tasks.filter((t) => t.status === "needs_review").length;
  const nobody = tasks.filter((t) => !t.assignedTo && ["late", "today", "tomorrow", "later"].includes(taskGroup(t, today)) && !isTaskDone(t.status)).length;

  const shown = tab ? tasks.filter((t) => tab.statuses.includes(t.status)) : tasks;
  const groups = groupTasks(shown, today);
  const photos = await getVillaHeroUrls([...new Set(shown.flatMap((t) => (t.villaId ? [t.villaId] : [])))]).catch(
    (): Record<string, string> => ({}),
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Cleaning tasks"
        lead="Turnovers, deep cleans and checks of the common areas."
        actions={
          <>
            <Link href="/dashboard/operations/linen" className="btn btn-secondary btn-sm">
              Linen
            </Link>
            <Link href="/dashboard/operations/turnovers" className="btn btn-secondary btn-sm">
              Turnover board
            </Link>
            <TaskAddButton
              villas={villaOpts}
              projects={projectOpts}
              appUsers={userOpts}
              templates={templateOpts}
              defaultCategory="housekeeping"
              label="Other task"
            />
            {canAssign && <OrderCleaningButton villas={plan.villas.map((v) => ({ id: v.villaId, code: v.villaCode }))} day={planDay} today={today} className="btn btn-primary btn-sm" />}
          </>
        }
      />
      <DbStatusNotice />
      {tasks.length > 0 && (
        <FigureStrip
          lead={{
            label: "Done today",
            value: `${done} of ${todays.length}`,
            share: todays.length > 0 ? done / todays.length : 0,
            sub: todays.length === 0 ? "Nothing planned for today" : done === todays.length ? "All of today's cleaning is finished" : `${todays.length - done} still to finish`,
          }}
          rest={[
            { label: "To check", value: toCheck, sub: "finished, waiting for you", tone: toCheck > 0 ? "danger" : undefined },
            { label: "Without a cleaner", value: nobody, sub: "open tasks", tone: nobody > 0 ? "danger" : undefined },
            { label: "Late", value: late, sub: "from earlier days", tone: late > 0 ? "danger" : undefined },
          ]}
        />
      )}
      {plan.cleaners.length > 0 && (
        <WorkCard
          title="Cleaners by hour"
          aside={
            <>
              <nav className="work-seg" aria-label="Which day to plan">
                <Link href="/dashboard/operations/housekeeping" aria-current={planDay === today ? "page" : undefined}>
                  Today
                </Link>
                <Link href="/dashboard/operations/housekeeping?day=tomorrow" aria-current={planDay === tomorrow ? "page" : undefined}>
                  Tomorrow
                </Link>
              </nav>
              {canAssign && plan.slots.some((s) => s.kind === "proposed") && <PlanDayButton day={planDay} />}
            </>
          }
        >
          <CleaningTimeline plan={plan} />
          <TimelineKey plan={plan} />
        </WorkCard>
      )}
      <WorkCard
        title={tab?.label ?? "All tasks"}
        count={shown.length}
        aside={
          tasks.length > 0 && (
            <nav className="work-seg" aria-label="Which tasks to show">
              <Link href="/dashboard/operations/housekeeping" aria-current={tab ? undefined : "page"}>
                All
              </Link>
              {TABS.map((t) => (
                <Link key={t.key} href={`/dashboard/operations/housekeeping?status=${t.key}`} aria-current={t === tab ? "page" : undefined}>
                  {t.label}
                </Link>
              ))}
            </nav>
          )
        }
      >
        {shown.length === 0 ? (
          <NoItemsYet
            entityLabel="cleaning tasks"
            description={tab ? "Nothing here right now." : "Add the first cleaning by hand. Villas that guests leave today are on the turnover board."}
            addHref="/dashboard/operations/tasks/new"
            addLabel="New cleaning"
          />
        ) : (
          groups.map((g) => {
            const list = (
              <ul className="stays tasks">
                {g.tasks.map((t) => (
                  <TaskCard
                    key={t.id}
                    task={t}
                    href={`/dashboard/operations/housekeeping/${t.id}`}
                    photo={t.villaId ? photos[t.villaId] : undefined}
                    showDay={g.id !== "today" && g.id !== "tomorrow"}
                    pick={
                      canAssign && t.villaId && ["open", "scheduled", "blocked"].includes(t.status) ? (
                        <CleanerPicker taskId={t.id} villa={t.villaCode ?? "this villa"} current={t.assignedTo} className="pickup" label={t.assignedToName ?? "Choose a cleaner"} />
                      ) : undefined
                    }
                    menu={
                      <OperationsRowActions
                        kind="task"
                        row={{
                          id: t.id,
                          displayName: t.title,
                          detailHref: `/dashboard/operations/housekeeping/${t.id}`,
                          values: {
                            title: t.title,
                            description: t.description ?? "",
                            category: t.category,
                            priority: t.priority,
                            scheduledFor: t.scheduledFor ?? "",
                          },
                        }}
                      />
                    }
                  />
                ))}
              </ul>
            );
            // Closed work stays folded, unless it is all there is to see.
            return g.id === "closed" && groups.length > 1 ? (
              <details key={g.id} className="work-group">
                <summary>
                  {g.title} <span>{g.tasks.length}</span>
                </summary>
                {list}
              </details>
            ) : (
              <div key={g.id} className="work-group">
                <h3>
                  {g.title} <span>{g.tasks.length}</span>
                </h3>
                {list}
              </div>
            );
          })
        )}
      </WorkCard>
    </div>
  );
}
