import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { getDevelopmentProjectBySlug } from "@/lib/development/server/projects";
import {
  listProjectTasks,
  listTaskDependenciesForTasks,
} from "@/lib/development/server/schedule/schedule-queries";
import { listKeyDates } from "@/lib/development/server/schedule/key-dates";
import { KEY_DATE_ROWS } from "@/lib/development/server/schedule/key-dates-pure";
import { safeQuery } from "@/lib/development/safe-query";
import { showDate } from "@/lib/display";
import { GanttChart } from "@/components/development/schedule/gantt-chart";
import { RecomputeCriticalPathButton } from "@/components/development/schedule/recompute-critical-path-button";

export const metadata: Metadata = { title: "Schedule · Development OS" };
export const dynamic = "force-dynamic";

export default async function ProjectSchedulePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Schedule</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const detail = await getDevelopmentProjectBySlug(slug);
  if (!detail || detail.source !== "db") notFound();
  const { project } = detail;

  const tasks = await listProjectTasks({ projectId: project.realProjectId });
  const taskIds = tasks.map((t) => t.id);
  const [deps, keyDates] = await Promise.all([
    listTaskDependenciesForTasks(taskIds),
    safeQuery("schedule.keyDates", listKeyDates(project.realProjectId), null),
  ]);

  const ganttTasks = tasks.map((t) => ({
    id: t.id,
    taskCode: t.taskCode,
    name: t.name,
    plannedStart: t.plannedStart,
    plannedFinish: t.plannedFinish,
    isOnCriticalPath: t.isOnCriticalPath,
    status: t.status,
  }));

  const cpCount = tasks.filter((t) => t.isOnCriticalPath).length;
  const inProgressCount = tasks.filter((t) => t.status === "in_progress").length;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href={`/development-os/projects/${slug}`}>{project.name}</Link> /{" "}
            <span>Schedule</span>
          </div>
          <h1>Schedule (Gantt)</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Red bars are on the critical path. It updates when tasks change and every night.
          </p>
        </div>
        <div className="actions">
          <div className="flex gap-2">
            <RecomputeCriticalPathButton projectId={project.realProjectId} />
            <Button asChild variant="secondary">
              <Link href={`/development-os/projects/${slug}/schedule/lookahead`}>
                Lookahead
              </Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={`/development-os/projects/${slug}/schedule/tasks`}>
                Task list
              </Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href={`/development-os/projects/${slug}`}>
                <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
                Project
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <div>
        <h2 className="section-title">Gantt</h2>
        <GanttChart tasks={ganttTasks} dependencies={deps} keyDates={keyDates ?? []} />
      </div>

      {keyDates === null ? (
        <p className="mt-6 text-sm text-ink-tertiary">Key dates could not be loaded. Reload the page to try again.</p>
      ) : (
        keyDates.length > 0 && (
          <div className="mt-6">
            <h2 className="section-title">Key dates</h2>
            <div className="grid gap-6 md:grid-cols-3">
              {KEY_DATE_ROWS.map((row) => ({ ...row, dates: keyDates.filter((k) => k.kind === row.kind) }))
                .filter((row) => row.dates.length > 0)
                .map((row) => (
                  <div key={row.kind} className="min-w-0">
                    <h3 className="mb-2 text-sm font-medium">{row.title}</h3>
                    <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm text-ink-secondary">
                      {row.dates.map((k, i) => (
                        <li key={`${k.date}-${i}`} className="break-words">
                          <span className="text-ink-tertiary">{showDate(k.date)}</span> {k.label}
                          {k.done && ", done"}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          </div>
        )
      )}
    </DevelopmentShell>
  );
}
