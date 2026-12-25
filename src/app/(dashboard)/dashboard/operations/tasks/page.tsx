import { humanize } from "@/lib/display";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { groupTasks } from "@/features/operations/task-groups";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { baliDate } from "@/lib/stay-dates";
import { DbStatusNotice } from "@/components/admin/db-status";
import { TaskCard } from "@/components/operations/task-card";
import { TaskAddButton } from "@/components/operations/task-add-button";
import {
  listChecklistTemplates,
  listOperationTasks,
} from "@/features/operations/services";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listAppUsers } from "@/features/auth/users-service";
import type { ListOperationTaskFilters } from "@/features/operations/services";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import {
  FilterPills,
  NoItemsYet,
  type FilterPillItem,
} from "@/components/ui/primitives";

export const metadata = { title: "Operations · Tasks" };
export const dynamic = "force-dynamic";

const STATUSES = [
  "open",
  "scheduled",
  "in_progress",
  "blocked",
  "needs_review",
  "completed",
  "approved",
  "cancelled",
];
const CATEGORIES = ["housekeeping", "maintenance", "inspection", "guest_request"];

export default async function OperationsTasksList({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; category?: string; priority?: string }>;
}) {
  const sp = await searchParams;
  const filters: ListOperationTaskFilters = {};
  if (sp.status) filters.status = sp.status;
  if (sp.category) filters.category = sp.category;
  if (sp.priority) filters.priority = sp.priority;

  const [tasks, villas, projects, users, templates] = await Promise.all([
    listOperationTasks({ ...filters, limit: 200 }),
    listVillas(),
    listProjects(),
    listAppUsers(),
    listChecklistTemplates(),
  ]);
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const userOpts = users.map((u) => ({ id: u.id, label: `${u.fullName} · ${u.email}` }));
  const templateOpts = templates.map((t) => ({ id: t.id, label: t.name }));

  const statusPills: FilterPillItem[] = [
    { value: "", label: "All", href: "/dashboard/operations/tasks" },
    ...STATUSES.map((s) => ({
      value: s,
      label: String(humanize(s)),
      href: `/dashboard/operations/tasks?status=${s}`,
    })),
  ];
  const categoryPills: FilterPillItem[] = CATEGORIES.map((c) => ({
    value: c,
    label: String(humanize(c)),
    href: `/dashboard/operations/tasks?category=${c}`,
  }));
  const currentStatusKey = sp.status ?? "";

  const groups = groupTasks(tasks, baliDate());
  const photos = await getVillaHeroUrls([...new Set(tasks.flatMap((t) => (t.villaId ? [t.villaId] : [])))]).catch(
    (): Record<string, string> => ({}),
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Tasks"
        lead="Cleaning, repairs, checks and guest requests in one list."
        actions={
          <TaskAddButton
            villas={villaOpts}
            projects={projectOpts}
            appUsers={userOpts}
            templates={templateOpts}
          />
        }
      />

      <DbStatusNotice />

      <div className="flex flex-col gap-4">
        <FilterPills items={statusPills} current={currentStatusKey} label="Status" />
        <FilterPills
          items={categoryPills}
          current={sp.category ?? ""}
          label="Category"
        />
      </div>

      <WorkCard title="Tasks" count={tasks.length}>
        {tasks.length === 0 ? (
          <NoItemsYet
            entityLabel="tasks"
            description={
              sp.status || sp.category || sp.priority
                ? "No tasks match these filters."
                : "Create your first operations task."
            }
            addHref="/dashboard/operations/tasks/new"
            addLabel="New task"
          />
        ) : (
          groups.map((g) => {
            const list = (
              <ul className="stays tasks">
                {g.tasks.map((t) => (
                  <TaskCard
                    key={t.id}
                    task={t}
                    href={`/dashboard/operations/tasks/${t.id}`}
                    photo={t.villaId ? photos[t.villaId] : undefined}
                    showDay={g.id !== "today" && g.id !== "tomorrow"}
                    menu={
                      <OperationsRowActions
                        kind="task"
                        row={{
                          id: t.id,
                          displayName: t.title,
                          detailHref: `/dashboard/operations/tasks/${t.id}`,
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
