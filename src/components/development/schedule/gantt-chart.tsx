import { showDate } from "@/lib/display";
import { KEY_DATE_ROWS, type KeyDate } from "@/lib/development/server/schedule/key-dates-pure";

/**
 * Server-rendered schedule: no chart library, no client JS. Positions along
 * the time axis are percentages, so a short project fills the card and a long
 * one scrolls sideways under the fixed task column. Thin lines between tasks
 * are drawn as one SVG behind the bars.
 */

const ROW = 48;
/** Below this many pixels per day the chart scrolls instead of shrinking. */
const MIN_DAY_WIDTH = 2.6;
const MS_PER_DAY = 86_400_000;
const CRITICAL = "#B0512F";

const at = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const diffDays = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
const short = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(at(iso));

export interface GanttTask {
  id: string;
  taskCode: string;
  name: string;
  plannedStart: string; // YYYY-MM-DD
  plannedFinish: string;
  isOnCriticalPath: boolean;
  status: string;
}

export interface GanttDependency {
  predecessorId: string;
  successorId: string;
}

const STATE: Record<string, string> = { completed: "Done", in_progress: "In progress" };

export function GanttChart({
  tasks,
  dependencies,
  keyDates = [],
  today = new Date(),
}: {
  tasks: GanttTask[];
  dependencies: GanttDependency[];
  keyDates?: KeyDate[];
  today?: Date;
}) {
  if (tasks.length === 0) {
    return <p className="soft-card soft-none">No tasks yet. Add the first one from the task list.</p>;
  }

  // Whole months, so that every month on the scale has its full width.
  const all = [...tasks.flatMap((t) => [t.plannedStart, t.plannedFinish]), ...keyDates.map((k) => k.date)].map((d) => at(d).getTime());
  const first = new Date(Math.min(...all));
  const last = new Date(Math.max(...all));
  const from = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
  const to = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1));
  const totalDays = diffDays(from, to);
  const pct = (days: number) => `${(days / totalDays) * 100}%`;

  const months: { label: string; year: string | null; start: number; days: number }[] = [];
  for (let m = new Date(from); m < to; ) {
    const next = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
    months.push({
      label: m.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
      year: months.length === 0 || m.getUTCMonth() === 0 ? String(m.getUTCFullYear()) : null,
      start: diffDays(from, m),
      days: diffDays(m, next),
    });
    m = next;
  }

  const todayOffset = diffDays(from, today);
  const markRows = KEY_DATE_ROWS.filter((r) => keyDates.some((k) => k.kind === r.kind));
  const rowOf = new Map(tasks.map((t, i) => [t.id, i]));
  const links = dependencies.flatMap((d) => {
    const a = rowOf.get(d.predecessorId);
    const b = rowOf.get(d.successorId);
    if (a === undefined || b === undefined) return [];
    const x1 = diffDays(from, at(tasks[a].plannedFinish)) + 1;
    const x2 = diffDays(from, at(tasks[b].plannedStart));
    const y1 = a * ROW + ROW / 2;
    const y2 = b * ROW + ROW / 2;
    const turn = Math.max(x1, x2 - 1);
    return [{ key: `${d.predecessorId}-${d.successorId}`, d: `M ${x1} ${y1} H ${turn} V ${y2} H ${x2}` }];
  });

  return (
    <div className="gantt">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll area has to be reachable by keyboard */}
      <div className="gantt-scroll" tabIndex={0} role="region" aria-label="Construction schedule by month">
        <div className="gantt-body" style={{ "--days": `${Math.round(totalDays * MIN_DAY_WIDTH)}px`, "--row": `${ROW}px` } as React.CSSProperties}>
          <div className="gantt-names">
            <div className="gantt-scale" />
            {markRows.map((r) => <div key={r.kind} className="row mark"><b>{r.title}</b></div>)}
            {tasks.map((t) => (
              <div key={t.id} className="row" title={`${t.taskCode}: ${t.name}`}>
                <b>{t.name}</b>
                <small>{t.taskCode}</small>
              </div>
            ))}
          </div>
          <div className="gantt-time">
            <div className="gantt-scale">
              {months.map((m) => (
                <span key={m.start} style={{ left: pct(m.start), width: pct(m.days) }}>
                  {m.label}
                  {m.year && <i> {m.year}</i>}
                </span>
              ))}
            </div>
            <div className="gantt-lines" aria-hidden>
              {months.map((m) => <i key={m.start} style={{ left: pct(m.start) }} />)}
            </div>
            {markRows.map((r) => {
              const own = keyDates.filter((k) => k.kind === r.kind);
              return (
                <div key={r.kind} className="row mark" data-kind={r.kind}>
                  {own.map((k, i) => {
                    const x = diffDays(from, at(k.date)) + 0.5;
                    const next = own[i + 1] ? diffDays(from, at(own[i + 1].date)) : totalDays;
                    return (
                      <span key={`${k.date}-${i}`} className={totalDays - x < totalDays * 0.14 ? "dia before" : "dia"} data-done={k.done || undefined} title={`${showDate(k.date)}: ${k.label}${k.done ? " (done)" : ""}`} style={{ left: pct(x), width: pct(next - x) }}>
                        <i aria-hidden />
                        <em>{k.label}</em>
                      </span>
                    );
                  })}
                </div>
              );
            })}
            <div className="gantt-tasks">
              <svg viewBox={`0 0 ${totalDays} ${tasks.length * ROW}`} preserveAspectRatio="none" aria-hidden>
                {links.map((l) => <path key={l.key} d={l.d} fill="none" stroke="#A3A795" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />)}
              </svg>
              {tasks.map((t) => {
                const x = diffDays(from, at(t.plannedStart));
                const w = diffDays(at(t.plannedStart), at(t.plannedFinish)) + 1;
                const state = t.isOnCriticalPath ? "critical" : t.status;
                const dates = `${short(t.plannedStart)} to ${short(t.plannedFinish)}`;
                // A short bar has no room for its dates: they go beside it.
                const inside = w / totalDays > 0.16;
                const before = !inside && (x + w) / totalDays > 0.84;
                return (
                  <div key={t.id} className="row">
                    <span
                      className="bar"
                      data-state={state}
                      title={`${t.name}: ${dates}. ${STATE[t.status] ?? "Planned"}${t.isOnCriticalPath ? ", critical path" : ""}`}
                      style={{ left: pct(x), width: pct(w), ...(t.isOnCriticalPath ? { background: CRITICAL } : null) }}
                    >
                      <em className={inside ? undefined : before ? "out before" : "out"}>{dates}</em>
                    </span>
                  </div>
                );
              })}
            </div>
            {todayOffset >= 0 && todayOffset < totalDays && (
              <div className="gantt-today" style={{ left: pct(todayOffset) }}><span>Today</span></div>
            )}
          </div>
        </div>
      </div>
      <ul className="gantt-key">
        <li><i className="bar" data-state="planned" />Planned</li>
        <li><i className="bar" data-state="in_progress" />In progress</li>
        <li><i className="bar" data-state="completed" />Done</li>
        <li><i className="bar" style={{ background: CRITICAL }} />Critical path: a delay here moves the finish</li>
        {markRows.length > 0 && <li><i className="d" data-done />Key date, empty until done</li>}
      </ul>
    </div>
  );
}
