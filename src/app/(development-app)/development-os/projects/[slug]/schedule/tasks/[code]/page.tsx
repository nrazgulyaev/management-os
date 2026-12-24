import { humanize, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import {
  getProjectTaskByCode,
  listTaskDependenciesForTasks,
  listProjectTasks,
  getTaskProjectRef,
} from "@/lib/development/server/schedule/schedule-queries";
import {
  TaskStatusProgressControls,
  TaskEditControls,
  AddDependencyControl,
} from "./_controls";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata: Metadata = { title: "Task · Development OS" };
export const dynamic = "force-dynamic";

export default async function TaskDetailPage({
  params,
}: {
  params: Promise<{ slug: string; code: string }>;
}) {
  const { slug, code } = await params;
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Task</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const task = await getProjectTaskByCode(decodeURIComponent(code));
  if (!task) notFound();
  const deps = await listTaskDependenciesForTasks([task.id]);
  const predecessors = deps.filter((d) => d.successorId === task.id);
  const successors = deps.filter((d) => d.predecessorId === task.id);

  // Sibling tasks for the add-dependency picker (same project, excluding self).
  const ref = await getTaskProjectRef(task.id);
  const siblingTasks = ref
    ? (await listProjectTasks({ projectId: ref.projectId }))
        .filter((t) => t.id !== task.id)
        .map((t) => ({ id: t.id, taskCode: t.taskCode, name: t.name }))
    : [];

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href={`/development-os/projects/${slug}/schedule`}>Schedule</Link> /{" "}
            <Link href={`/development-os/projects/${slug}/schedule/tasks`}>Tasks</Link> /{" "}
            <span>{task.taskCode}</span>
          </div>
          <h1>{task.name}</h1>
          {task.description && (
            <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
              {task.description}
            </p>
          )}
        </div>
        <div className="actions">
          <Button asChild variant="secondary">
            <Link href={`/development-os/projects/${slug}/schedule/tasks`}>
              <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
              Tasks
            </Link>
          </Button>
        </div>
      </div>

      <div>
        <h2 className="section-title">Status</h2>
        <Card padding="default">
          <div className="flex items-center gap-2">
            <HandoffBadge tone={task.status === "completed" ? "ok" : "info"}>
              {humanize(task.status)}
            </HandoffBadge>
            {task.isOnCriticalPath && <HandoffBadge tone="danger">Critical path</HandoffBadge>}
            <span className="text-xs text-ink-tertiary">
              {Number(task.progressPercentage).toFixed(0)}% complete
            </span>
          </div>
        </Card>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2.5">
          <div className="label">Manage</div>
          <TaskEditControls
            taskId={task.id}
            name={task.name}
            plannedStart={task.plannedStart}
            plannedFinish={task.plannedFinish}
            notes={task.notes ?? null}
          />
        </div>
        <Card padding="default">
          <TaskStatusProgressControls
            taskId={task.id}
            status={task.status}
            progressPercentage={Number(task.progressPercentage)}
          />
        </Card>
      </div>

      <div>
        <h2 className="section-title">Schedule</h2>
        <Card padding="default">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">
            <Field label="Planned start" value={task.plannedStart} />
            <Field label="Planned finish" value={task.plannedFinish} />
            <Field label="Duration (days)" value={String(task.durationDays ?? "—")} />
            <Field label="Early start" value={task.earlyStart ?? "—"} />
            <Field label="Early finish" value={task.earlyFinish ?? "—"} />
            <Field label="Late start" value={task.lateStart ?? "—"} />
            <Field label="Late finish" value={task.lateFinish ?? "—"} />
            <Field
              label="Total float (days)"
              value={
                task.totalFloatDays != null ? String(task.totalFloatDays) : "—"
              }
            />
            <Field
              label="CP last computed"
              value={
                task.cpLastComputedAt
                  ? showMoment(task.cpLastComputedAt)
                  : "Never"
              }
            />
          </div>
        </Card>
      </div>

      <div>
        <h2 className="section-title">Dependencies</h2>
        <Card padding="default">
          <div className="mb-3">
            <AddDependencyControl
              taskId={task.id}
              slug={slug}
              taskCode={task.taskCode}
              candidates={siblingTasks}
            />
          </div>
          {predecessors.length + successors.length === 0 ? (
            <p className="text-sm text-ink-tertiary">
              No dependencies. This task starts and finishes independently.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="text-[11px] uppercase tracking-wide text-ink-tertiary mb-2">
                  Predecessors
                </div>
                <ul className="space-y-1">
                  {predecessors.map((d) => (
                    <li
                      key={d.id}
                      className="text-xs font-mono border border-line-soft rounded px-2 py-1"
                    >
                      {d.predecessorId.slice(0, 8)} ({humanize(d.dependencyType)}, lag{" "}
                      {d.lagDays}d)
                    </li>
                  ))}
                  {predecessors.length === 0 && (
                    <li className="text-xs text-ink-tertiary">—</li>
                  )}
                </ul>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wide text-ink-tertiary mb-2">
                  Successors
                </div>
                <ul className="space-y-1">
                  {successors.map((d) => (
                    <li
                      key={d.id}
                      className="text-xs font-mono border border-line-soft rounded px-2 py-1"
                    >
                      {d.successorId.slice(0, 8)} ({humanize(d.dependencyType)}, lag{" "}
                      {d.lagDays}d)
                    </li>
                  ))}
                  {successors.length === 0 && (
                    <li className="text-xs text-ink-tertiary">—</li>
                  )}
                </ul>
              </div>
            </div>
          )}
        </Card>
      </div>
    </DevelopmentShell>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-ink-tertiary">
        {label}
      </div>
      <div className="mt-0.5 text-sm">{value}</div>
    </div>
  );
}
