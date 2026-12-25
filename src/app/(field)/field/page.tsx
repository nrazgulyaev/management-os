import Link from "next/link";
import { Navigation } from "lucide-react";
import { TileMap } from "@/components/villas/tile-map";
import { dayRoute, routeLinks } from "@/features/operations/day-route";
import { googleDirectionsUrl, type LatLng } from "@/features/villas/geo";
import { FieldQuickActions } from "@/components/field/field-quick-actions";
import { MobileTaskCard } from "@/components/ui/primitives";
import type { MobileTaskStatus } from "@/components/ui/primitives";
import { listTasksForCurrentStaff, type OperationTaskRow } from "@/features/operations/services";
import { listCurrentReadiness } from "@/features/readiness/services";
import { isDbConfigured } from "@/lib/env";
import type { WithSource } from "@/features/types";
import { baliDate } from "@/features/availability/villa-availability";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { sentenceCase } from "@/lib/utils";
import { baliGreeting, baliToday } from "@/lib/greeting";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";

export const metadata = { title: "Today — Field" };
export const dynamic = "force-dynamic";

function buildDemoTasks(): WithSource<OperationTaskRow>[] {
  const today = new Date();
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const offset = (days: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + days);
    return ymd(d);
  };
  const nowIso = today.toISOString();
  let serial = 0;
  const next = () => {
    serial += 1;
    return `OPS-DEMO-${String(serial).padStart(4, "0")}`;
  };
  type Item = Partial<WithSource<OperationTaskRow>> & {
    title: string;
    villaCode: string;
    category: WithSource<OperationTaskRow>["category"];
    priority: WithSource<OperationTaskRow>["priority"];
    status: WithSource<OperationTaskRow>["status"];
    scheduledFor: string | null;
    estimatedMinutes: number;
    completed?: boolean;
  };
  const items: Item[] = [
    // Overdue (2)
    {
      title: "Pool service · Eternal S5",
      villaCode: "EV-S5",
      category: "maintenance",
      priority: "high",
      status: "scheduled",
      scheduledFor: offset(-1),
      estimatedMinutes: 30,
    },
    {
      title: "Damage report follow-up · Enso S2",
      villaCode: "ES-S2",
      category: "maintenance",
      priority: "urgent",
      status: "scheduled",
      scheduledFor: offset(-2),
      estimatedMinutes: 60,
    },
    // Today (5)
    {
      title: "Checkout cleaning · Enso S5",
      villaCode: "ES-S5",
      category: "housekeeping",
      priority: "high",
      status: "scheduled",
      scheduledFor: offset(0),
      estimatedMinutes: 180,
    },
    {
      title: "Arrival inspection · Eternal S5",
      villaCode: "EV-S5",
      category: "inspection",
      priority: "high",
      status: "scheduled",
      scheduledFor: offset(0),
      estimatedMinutes: 30,
    },
    {
      title: "AC maintenance · Eternal S6",
      villaCode: "EV-S6",
      category: "maintenance",
      priority: "normal",
      status: "scheduled",
      scheduledFor: offset(0),
      estimatedMinutes: 90,
    },
    {
      title: "Utility top-up · Enso S1",
      villaCode: "ES-S1",
      category: "maintenance",
      priority: "normal",
      status: "scheduled",
      scheduledFor: offset(0),
      estimatedMinutes: 30,
    },
    {
      title: "Guest service delivery · Enso S5 (breakfast)",
      villaCode: "ES-S5",
      category: "guest_request",
      priority: "high",
      status: "scheduled",
      scheduledFor: offset(0),
      estimatedMinutes: 45,
    },
    // In progress (2)
    {
      title: "Inventory restock · Berawa store",
      villaCode: "ES-S5",
      category: "housekeeping",
      priority: "normal",
      status: "in_progress",
      scheduledFor: offset(0),
      estimatedMinutes: 60,
    },
    {
      title: "Pool service · Enso S6",
      villaCode: "ES-S6",
      category: "maintenance",
      priority: "normal",
      status: "in_progress",
      scheduledFor: offset(0),
      estimatedMinutes: 30,
    },
    // Done today (3)
    {
      title: "Arrival inspection · Enso S5",
      villaCode: "ES-S5",
      category: "inspection",
      priority: "high",
      status: "completed",
      scheduledFor: offset(0),
      estimatedMinutes: 30,
      completed: true,
    },
    {
      title: "Pool service · Eternal S6",
      villaCode: "EV-S6",
      category: "maintenance",
      priority: "normal",
      status: "completed",
      scheduledFor: offset(0),
      estimatedMinutes: 30,
      completed: true,
    },
    {
      title: "Common-area inspection · Enso pool deck",
      villaCode: "ES-S5",
      category: "inspection",
      priority: "normal",
      status: "approved",
      scheduledFor: offset(0),
      estimatedMinutes: 60,
      completed: true,
    },
    // Upcoming (3)
    {
      title: "Deep clean · Eternal S1",
      villaCode: "EV-S1",
      category: "housekeeping",
      priority: "normal",
      status: "scheduled",
      scheduledFor: offset(2),
      estimatedMinutes: 360,
    },
    {
      title: "Preventive AC inspection · Enso S2",
      villaCode: "ES-S2",
      category: "maintenance",
      priority: "normal",
      status: "scheduled",
      scheduledFor: offset(3),
      estimatedMinutes: 90,
    },
    {
      title: "Arrival inspection · Eternal S6",
      villaCode: "EV-S6",
      category: "inspection",
      priority: "high",
      status: "scheduled",
      scheduledFor: offset(1),
      estimatedMinutes: 30,
    },
  ];

  return items.map((it) => {
    const code = next();
    return {
    source: "mock" as const,
    id: `demo-${code.toLowerCase()}`,
    taskCode: code,
    title: it.title,
    description: null,
    category: it.category,
    priority: it.priority,
    status: it.status,
    taskSource: "manual",
    villaId: null,
    villaCode: it.villaCode,
    coordinates: DEMO_PLACES[it.villaCode] ?? null,
    projectId: null,
    projectName: null,
    assignedTo: null,
    assignedToName: "You",
    scheduledFor: it.scheduledFor,
    dueAt: null,
    startedAt: it.status === "in_progress" ? nowIso : null,
    completedAt: it.completed ? nowIso : null,
    approvedAt: it.status === "approved" ? nowIso : null,
    estimatedMinutes: it.estimatedMinutes,
    actualMinutes: it.completed ? it.estimatedMinutes : null,
    internalNotes: null,
    ownerVisible: false,
    guestVisible: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    };
  });
}

/** Made-up places around Berawa for the walkthrough without a database. */
const DEMO_PLACES: Record<string, LatLng> = {
  "ES-S1": { lat: -8.6611, lng: 115.1389 },
  "ES-S5": { lat: -8.6623, lng: 115.1401 },
  "EV-S5": { lat: -8.6502, lng: 115.1475 },
  "EV-S6": { lat: -8.6538, lng: 115.1322 },
};

const demoTasks: WithSource<OperationTaskRow>[] = buildDemoTasks();

function isOpenStatus(s: string) {
  return s !== "completed" && s !== "approved" && s !== "cancelled";
}

function shortDay(iso: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));
}

function toMobileStatus(s: string): MobileTaskStatus {
  if (s === "completed" || s === "approved") return "complete";
  if (s === "in_progress") return "in_progress";
  if (s === "cancelled") return "blocked";
  return "pending";
}

export default async function FieldHome() {
  const live = isDbConfigured();
  const [liveTasks, readinessRows] = await Promise.all([
    live ? listTasksForCurrentStaff() : Promise.resolve([] as WithSource<OperationTaskRow>[]),
    live ? listCurrentReadiness() : Promise.resolve([]),
  ]);
  // Demo tasks only in the no-DB walkthrough mode. A signed-in worker with
  // nothing assigned sees an honest empty day, not invented work.
  const tasks = live ? liveTasks : demoTasks;
  const readinessByVilla: Record<string, string> = {};
  for (const r of readinessRows) readinessByVilla[r.villaId] = r.readinessStatus;

  const today = baliDate();
  const overdue = tasks.filter(
    (t) =>
      isOpenStatus(t.status) &&
      t.scheduledFor !== null &&
      t.scheduledFor < today,
  );
  const todayTasks = tasks.filter(
    (t) => isOpenStatus(t.status) && t.scheduledFor === today,
  );
  const upcoming = tasks.filter(
    (t) =>
      isOpenStatus(t.status) &&
      t.scheduledFor !== null &&
      t.scheduledFor > today,
  );
  const closed = tasks.filter((t) => !isOpenStatus(t.status));

  const counts = {
    overdue: overdue.length,
    today: todayTasks.length,
    upcoming: upcoming.length,
    inProgress: tasks.filter((t) => t.status === "in_progress").length,
    doneToday: closed.filter((t) => t.completedAt && baliDate(new Date(t.completedAt)) === today).length,
  };

  const firstName = live ? (await getCurrentAppUser())?.fullName?.split(/\s+/)[0] : null;

  return (
    <div className="flex flex-col gap-6">
      <PortalHeading
        photo="villa-courtyard"
        title={firstName ? `${baliGreeting()}, ${firstName}` : "Today's tasks"}
        lead={
          !live
            ? "Demo mode: sample tasks are shown because no database is connected."
            : tasks.length > 0
              ? baliToday()
              : "No tasks assigned to you yet. New work from your supervisor will appear here."
        }
      >
        <GlassStat label="Overdue" value={counts.overdue} />
        <GlassStat label="Today" value={counts.today} />
        <GlassStat label="Done today" value={counts.doneToday} />
      </PortalHeading>

      <TaskGroup
        title="Overdue"
        tone="warning"
        tasks={overdue}
        readinessByVilla={readinessByVilla}
        emptyHint="Nothing overdue."
      />
      <TaskGroup
        title="Today"
        tone="info"
        tasks={todayTasks}
        readinessByVilla={readinessByVilla}
        emptyHint="Nothing scheduled for today."
      />
      <DayMap tasks={[...overdue, ...todayTasks]} />
      <TaskGroup
        title="Upcoming"
        tone="neutral"
        tasks={upcoming}
        readinessByVilla={readinessByVilla}
        emptyHint="No upcoming tasks."
        collapsedByDefault
      />

      <div>
        <h2 className="field-group mb-3">Report</h2>
        <FieldQuickActions />
      </div>

      {!live && (
        <div className="mt-2 p-4 rounded-md border border-dashed border-line-soft bg-muted/30">
          <span className="text-label">Demo</span>
          <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
            The sample task at{" "}
            <Link href="/field/tasks/demo" className="underline">
              /field/tasks/demo
            </Link>{" "}
            walks through the field UX without a database.
          </p>
        </div>
      )}
    </div>
  );
}

/** Today's villas on a map, numbered in the order of the list. */
function DayMap({ tasks }: { tasks: WithSource<OperationTaskRow>[] }) {
  const { stops, unplaced } = dayRoute(tasks);
  if (stops.length === 0) return null;
  const links = routeLinks(stops);
  return (
    <section className="flex flex-col gap-3">
      <h2 className="field-group">Map of the day</h2>
      <TileMap
        label={`Map with ${stops.length} ${stops.length === 1 ? "villa" : "villas"} for today`}
        points={stops.map((s) => ({ at: s.at, item: s }))}
        pin={(here) => (
          <a href={googleDirectionsUrl(here[0].at)} target="_blank" rel="noopener noreferrer" className="tile-map-label" aria-label={`Directions to ${here.map((s) => `${s.n}, ${s.villaCode ?? "villa"}`).join("; ")}`}>
            {here.map((s) => s.n).join(", ")}
          </a>
        )}
      />
      <ol className="field-card m-0 list-none p-0">
        {stops.map((s) => (
          <li key={s.n} className="flex items-center gap-3 border-b border-line-soft px-4 py-2 last:border-b-0">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent text-[13px] font-semibold text-white">{s.n}</span>
            <span className="min-w-0 flex-1 text-[15px]">
              <b className="font-medium">{s.villaCode ?? "Villa"}</b>
              <span className="block truncate text-[13.5px] text-ink-tertiary">{s.tasks.length === 1 ? s.tasks[0].title : `${s.tasks.length} tasks`}</span>
            </span>
            <a href={googleDirectionsUrl(s.at)} target="_blank" rel="noopener noreferrer" className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-accent" aria-label={`Directions to ${s.villaCode ?? "the villa"}`}>
              <Navigation className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            </a>
          </li>
        ))}
      </ol>
      {stops.length > 1 &&
        links.map((href, i) => (
          <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="btn btn-secondary min-h-[48px] justify-center">
            {links.length === 1 ? "Open the whole route" : `Open route, part ${i + 1} of ${links.length}`}
          </a>
        ))}
      {unplaced.length > 0 && (
        <p className="m-0 text-[14px] text-ink-tertiary">
          Not on the map, because the villa has no location yet: {[...new Set(unplaced.map((t) => t.villaCode ?? t.title))].join(", ")}.
        </p>
      )}
    </section>
  );
}

function TaskGroup({
  title,
  tone,
  tasks,
  readinessByVilla,
  emptyHint,
  collapsedByDefault,
}: {
  title: string;
  tone: "warning" | "info" | "neutral";
  tasks: WithSource<OperationTaskRow>[];
  readinessByVilla: Record<string, string>;
  emptyHint: string;
  collapsedByDefault?: boolean;
}) {
  // An empty group says nothing on a phone, except today.
  if (tasks.length === 0 && title !== "Today") return null;

  return (
    <details open={!collapsedByDefault} className="group">
      <summary className="field-group" data-tone={tone}>
        {title} <span>{tasks.length}</span>
      </summary>
      {tasks.length === 0 && <p className="text-[14px] text-ink-tertiary mt-2">{emptyHint}</p>}
      <div className="flex flex-col gap-2 mt-3">
        {tasks.map((t) => {
          const href =
            t.source === "db" ? `/field/tasks/${t.id}` : "/field/tasks/demo";
          const readiness = t.villaId ? readinessByVilla[t.villaId] : null;
          const metaParts: string[] = [];
          if (t.villaCode) metaParts.push(t.villaCode);
          if (readiness) metaParts.push(readiness);
          if (t.source === "mock") metaParts.push("demo");
          return (
            <div key={t.id} className="field-task">
              <MobileTaskCard
                title={t.title}
                subtitle={sentenceCase([t.category.replace(/_/g, " "), t.priority !== "normal" && `${t.priority} priority`].filter(Boolean).join(", "))}
                status={toMobileStatus(t.status)}
                when={t.scheduledFor ? shortDay(t.scheduledFor) : undefined}
                meta={metaParts.length > 0 ? metaParts.join(" · ") : undefined}
                href={href}
              />
              {t.coordinates && isOpenStatus(t.status) && (
                <a href={googleDirectionsUrl(t.coordinates)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${t.villaCode ?? "the villa"}`}>
                  <Navigation className="h-4 w-4" strokeWidth={1.75} aria-hidden /> Directions
                </a>
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}
