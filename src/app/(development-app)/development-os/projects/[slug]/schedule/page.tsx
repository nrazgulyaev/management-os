import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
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

  const critical = tasks.filter((t) => t.isOnCriticalPath).length;
  const inProgress = tasks.filter((t) => t.status === "in_progress").length;
  const done = tasks.filter((t) => t.status === "completed").length;
  const finish = tasks.map((t) => t.plannedFinish).sort().at(-1);
  const base = `/development-os/projects/${slug}`;

  return (
    <DevelopmentShell>
      <div className="role-home flex flex-col">
        <p className="crumb-line">
          <Link href="/development-os">Development OS</Link> / <Link href={base}>{project.name}</Link> / <span>Schedule</span>
        </p>
        <PortalHeading
          photo="project-aerial"
          title={<>Construction <em>schedule</em></>}
          lead="Updated every night and whenever a task changes."
          actions={
            <>
              <nav className="seg" aria-label="Schedule views">
                <Link href={`${base}/schedule`} aria-current="page">Timeline</Link>
                <Link href={`${base}/schedule/lookahead`}>Lookahead</Link>
                <Link href={`${base}/schedule/tasks`}>Task list</Link>
              </nav>
              <RecomputeCriticalPathButton projectId={project.realProjectId} />
            </>
          }
        >
          <GlassStat label="Tasks" value={tasks.length} sub={`${done} done`} />
          <GlassStat label="In progress" value={inProgress} sub="right now" />
          <GlassStat label="Critical path" value={critical} sub={critical === 1 ? "task" : "tasks"} />
          {finish && <GlassStat label="Planned finish" value={showDate(finish)} />}
        </PortalHeading>
        <div className="mt-4">
          <GanttChart tasks={ganttTasks} dependencies={deps} keyDates={keyDates ?? []} />
        </div>
        {keyDates === null ? (
          <p className="mt-4 text-sm text-ink-tertiary">Key dates could not be loaded. Reload the page to try again.</p>
        ) : (
          keyDates.length > 0 && (
            <section className="soft-card !mt-4">
              <div className="soft-head">
                <div>
                  <h2>Key <em>dates</em></h2>
                  <p>{keyDates.filter((k) => k.done).length} of {keyDates.length} done</p>
                </div>
              </div>
              <ul className="soft-list key-dates">
                {keyDates.map((k, i) => {
                  const [dd, mmm, yyyy] = showDate(k.date).split(" ");
                  return (
                    <li key={`${k.date}-${i}`}>
                      <span className="tile date"><b>{dd}</b><i>{mmm}</i></span>
                      <span className="t">
                        <b>{k.label}</b>
                        <small>{KEY_DATE_ROWS.find((r) => r.kind === k.kind)?.title}, {yyyy}</small>
                      </span>
                      {k.done && <span className="r ok"><Check width={16} height={16} aria-hidden /> Done</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )
        )}
      </div>
    </DevelopmentShell>
  );
}
