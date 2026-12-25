import { showDate } from "@/lib/display";
import { KEY_DATE_ROWS, type KeyDate, type KeyDateKind } from "@/lib/development/server/schedule/key-dates-pure";
/**
 * Server-rendered SVG Gantt chart. No external library, no client JS —
 * tasks are rendered as horizontal bars with critical-path highlighting,
 * a "today" indicator line, and dependency arrows for FS edges.
 *
 * Dimensions are conservative: 24px per task row, 8px per day. For
 * projects with hundreds of tasks the page wraps the SVG in horizontal
 * scroll.
 */

const ROW_HEIGHT = 28;
const DAY_WIDTH = 8;
const HEADER_HEIGHT = 30;
const LEFT_PADDING = 200; // task name column

const MS_PER_DAY = 86_400_000;

function diffDays(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
}

const MARK_FILL: Record<KeyDateKind, string> = { payment: "#8A6212", approval: "#2F5D7A", handover: "#1E221B" };
/** Rough width of a label, so that a long name never runs into the next diamond. */
const CHAR_WIDTH = 6;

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

export function GanttChart({
  tasks,
  dependencies,
  keyDates = [],
}: {
  tasks: GanttTask[];
  dependencies: GanttDependency[];
  keyDates?: KeyDate[];
}) {
  if (tasks.length === 0) {
    return (
      <p className="text-sm text-ink-tertiary">
        No tasks to display. Add a task from the schedule tab.
      </p>
    );
  }

  // Compute project window.
  const marks = keyDates.map((k) => new Date(k.date));
  const startDates = [...tasks.map((t) => new Date(t.plannedStart)), ...marks];
  const finishDates = [...tasks.map((t) => new Date(t.plannedFinish)), ...marks];
  const projectStart = new Date(
    Math.min(...startDates.map((d) => d.getTime())),
  );
  const projectEnd = new Date(
    Math.max(...finishDates.map((d) => d.getTime())),
  );
  // Room for the last label, then ±3 days for visual breathing room.
  projectStart.setDate(projectStart.getDate() - 3);
  projectEnd.setDate(projectEnd.getDate() + (keyDates.length > 0 ? 20 : 3));
  const totalDays = diffDays(projectStart, projectEnd) + 1;

  const today = new Date();
  const todayOffset = diffDays(projectStart, today);

  const width = LEFT_PADDING + totalDays * DAY_WIDTH;
  const markRows = KEY_DATE_ROWS.filter((r) => keyDates.some((k) => k.kind === r.kind));
  // Diamonds sit under the header, above the first task.
  const top = HEADER_HEIGHT + markRows.length * ROW_HEIGHT;
  const height = top + tasks.length * ROW_HEIGHT;

  // Position lookup for dependency arrows.
  const taskRowIndex = new Map<string, number>();
  tasks.forEach((t, i) => taskRowIndex.set(t.id, i));

  function taskBar(task: GanttTask, index: number) {
    const start = new Date(task.plannedStart);
    const end = new Date(task.plannedFinish);
    const x = LEFT_PADDING + diffDays(projectStart, start) * DAY_WIDTH;
    const w = (diffDays(start, end) + 1) * DAY_WIDTH;
    const y = top + index * ROW_HEIGHT + 4;
    const fill = task.isOnCriticalPath
      ? "#B0512F" // red for critical
      : task.status === "completed"
        ? "#5E7A3A"
        : task.status === "in_progress"
          ? "#4F5D2F"
          : "#62675A";
    return (
      <g key={task.id}>
        <text
          x={4}
          y={y + 14}
          fontSize={11}
          fill="#1E221B"
          className="font-mono"
        >
          {task.taskCode.length > 12
            ? task.taskCode.slice(0, 11) + "…"
            : task.taskCode}
        </text>
        <text x={70} y={y + 14} fontSize={11} fill="#3A3F35">
          {task.name.length > 18 ? task.name.slice(0, 17) + "…" : task.name}
        </text>
        <rect
          x={x}
          y={y}
          width={Math.max(w, 4)}
          height={ROW_HEIGHT - 8}
          fill={fill}
          rx={2}
          opacity={0.85}
        />
        {task.isOnCriticalPath && (
          <text
            x={x + Math.max(w, 4) + 4}
            y={y + 14}
            fontSize={10}
            fill="#B0512F"
            fontWeight="bold"
          >
            CP
          </text>
        )}
      </g>
    );
  }

  function dependencyArrow(dep: GanttDependency, key: string) {
    const predIdx = taskRowIndex.get(dep.predecessorId);
    const succIdx = taskRowIndex.get(dep.successorId);
    if (predIdx === undefined || succIdx === undefined) return null;
    const predTask = tasks[predIdx];
    const succTask = tasks[succIdx];
    const predEnd = new Date(predTask.plannedFinish);
    const succStart = new Date(succTask.plannedStart);
    const x1 =
      LEFT_PADDING +
      (diffDays(projectStart, predEnd) + 1) * DAY_WIDTH;
    const y1 = top + predIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
    const x2 = LEFT_PADDING + diffDays(projectStart, succStart) * DAY_WIDTH;
    const y2 = top + succIdx * ROW_HEIGHT + ROW_HEIGHT / 2;
    return (
      <path
        key={key}
        d={`M ${x1} ${y1} L ${x1 + 4} ${y1} L ${x1 + 4} ${y2} L ${x2 - 2} ${y2}`}
        fill="none"
        stroke="#A3A795"
        strokeWidth={1}
        markerEnd="url(#arrowhead)"
        opacity={0.6}
      />
    );
  }

  function markRow(row: (typeof KEY_DATE_ROWS)[number], index: number) {
    const y = HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2;
    const own = keyDates.filter((k) => k.kind === row.kind);
    const xOf = (k: KeyDate) => LEFT_PADDING + (diffDays(projectStart, new Date(k.date)) + 0.5) * DAY_WIDTH;
    return (
      <g key={row.kind}>
        <rect y={y - ROW_HEIGHT / 2} width={width} height={ROW_HEIGHT} fill="#FBF7EE" />
        <text x={4} y={y + 4} fontSize={11} fill="#1E221B" fontWeight="bold">
          {row.title}
        </text>
        {own.map((k, i) => {
          const x = xOf(k);
          const room = Math.floor(((own[i + 1] ? xOf(own[i + 1]) - 8 : width) - x - 14) / CHAR_WIDTH);
          const label = k.label.length <= room ? k.label : room > 5 ? `${k.label.slice(0, room - 1)}…` : "";
          return (
            <g key={`${k.date}-${i}`}>
              <title>{`${showDate(k.date)}: ${k.label}${k.done ? " (done)" : ""}`}</title>
              <path d={`M ${x} ${y - 7} L ${x + 7} ${y} L ${x} ${y + 7} L ${x - 7} ${y} Z`} fill={k.done ? MARK_FILL[k.kind] : "#FFFFFF"} stroke={MARK_FILL[k.kind]} strokeWidth={2} />
              {label && (
                <text x={x + 12} y={y + 4} fontSize={11} fill="#3A3F35">
                  {label}
                </text>
              )}
            </g>
          );
        })}
      </g>
    );
  }

  return (
    <div className="overflow-x-auto">
      <svg
        width={width}
        height={height}
        style={{ minWidth: "100%", display: "block" }}
      >
        <defs>
          <marker
            id="arrowhead"
            markerWidth={6}
            markerHeight={6}
            refX={5}
            refY={3}
            orient="auto"
          >
            <polygon points="0 0, 6 3, 0 6" fill="#A3A795" />
          </marker>
        </defs>
        {/* Header */}
        <rect width={width} height={HEADER_HEIGHT} fill="#F2F2EC" />
        <text
          x={4}
          y={HEADER_HEIGHT - 8}
          fontSize={11}
          fill="#3A3F35"
          fontWeight="bold"
        >
          Task
        </text>
        <text
          x={LEFT_PADDING + 4}
          y={HEADER_HEIGHT - 8}
          fontSize={11}
          fill="#62675A"
        >
          {showDate(projectStart)} —{" "}
          {showDate(projectEnd)} ({totalDays} days)
        </text>

        {/* Row alternating bands */}
        {tasks.map((_, i) =>
          i % 2 === 0 ? null : (
            <rect
              key={`band-${i}`}
              x={LEFT_PADDING}
              y={top + i * ROW_HEIGHT}
              width={width - LEFT_PADDING}
              height={ROW_HEIGHT}
              fill="#F9F9F5"
            />
          ),
        )}

        {markRows.map((r, i) => markRow(r, i))}

        {/* Today line */}
        {todayOffset >= 0 && todayOffset < totalDays && (
          <line
            x1={LEFT_PADDING + todayOffset * DAY_WIDTH}
            y1={HEADER_HEIGHT - 4}
            x2={LEFT_PADDING + todayOffset * DAY_WIDTH}
            y2={height}
            stroke="#B0512F"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
        )}

        {/* Dependency arrows behind bars */}
        {dependencies.map((d, i) => dependencyArrow(d, `dep-${i}`))}

        {/* Task bars */}
        {tasks.map((t, i) => taskBar(t, i))}
      </svg>

      <p className="text-[11px] text-ink-tertiary mt-2">
        Bars: <span className="text-ink-secondary">grey = planned</span>,{" "}
        <span className="text-ink-secondary">dark green = in progress</span>,{" "}
        <span className="text-success">green = completed</span>,{" "}
        <span className="text-danger">red = critical path</span>. Vertical
        dashed line marks today.
        {markRows.length > 0 && " Diamonds are key dates: filled when done, empty while still ahead."}
      </p>
    </div>
  );
}
