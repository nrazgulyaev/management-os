import Link from "next/link";
import { Check, Navigation, TriangleAlert } from "lucide-react";
import { TileMap } from "@/components/villas/tile-map";
import { dayRoute, routeLinks } from "@/features/operations/day-route";
import { googleDirectionsUrl, type LatLng } from "@/features/villas/geo";
import { listTasksForCurrentStaff, type OperationTaskRow } from "@/features/operations/services";
import { taskHours, VillaVisit } from "@/components/field/villa-visit";
import { requireOrgId } from "@/features/auth/require-org";
import { fieldPhrase, fieldWords, type FieldLang } from "@/features/field/i18n";
import { readFieldLang } from "@/features/field/lang";
import { loadCleaningReports, type CleaningReport } from "@/features/operations/cleaning-report";
import { loadCleaningPlan } from "@/features/operations/cleaning-plan";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { isDbConfigured } from "@/lib/env";
import type { WithSource } from "@/features/types";
import { addDaysIso, baliDate } from "@/features/availability/villa-availability";
import { GateList } from "@/components/field/gate-list";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { baliGreeting } from "@/lib/greeting";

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

export default async function FieldHome() {
  const live = isDbConfigured();
  const guard = live && (await getCurrentUserContext()).roles.includes("security");
  const lang = await readFieldLang();
  const t = fieldWords(lang);
  const liveTasks = live ? await listTasksForCurrentStaff() : [];
  // Demo tasks only in the no-DB walkthrough mode. A signed-in worker with
  // nothing assigned sees an honest empty day, not invented work.
  const tasks = live ? liveTasks : demoTasks;

  const today = baliDate();
  const open = tasks.filter((x) => isOpenStatus(x.status) && x.status !== "needs_review");
  const overdue = open.filter((x) => x.scheduledFor !== null && x.scheduledFor < today);
  const todays = open.filter((x) => x.scheduledFor === today);
  const upcoming = open.filter((x) => x.scheduledFor !== null && x.scheduledFor > today).sort(byHour);
  const finished = tasks.filter((x) => !open.includes(x) && x.status !== "cancelled" && (x.scheduledFor === today || (x.completedAt && baliDate(new Date(x.completedAt)) === today)));

  // What is under way comes first, then what cannot wait, then the hours of the plan.
  const line = [...overdue, ...todays].sort((a, b) => rank(a) - rank(b) || byHour(a, b));
  const [lead, ...rest] = line;
  const [plan, photos, reports, me] = await Promise.all([
    live && lead ? requireOrgId().then((org) => loadCleaningPlan(org)).catch(() => null) : null,
    getVillaHeroUrls([...new Set([...line, ...upcoming, ...finished].flatMap((x) => (x.villaId ? [x.villaId] : [])))]).catch((): Record<string, string> => ({})),
    live ? requireOrgId().then((org) => loadCleaningReports(org, [...line, ...upcoming].filter((x) => x.category === "housekeeping").map((x) => x.id), { links: false })).catch((): Record<string, CleaningReport> => ({})) : ({} as Record<string, CleaningReport>),
    live ? getCurrentAppUser() : null,
  ]);
  const villa = (id: string | null) => plan?.villas.find((v) => v.villaId === id);
  const firstName = me?.fullName?.split(/\s+/)[0];
  const greeting = { "Good morning": t.morning, "Good afternoon": t.afternoon, "Good evening": t.evening }[baliGreeting()] ?? t.morning;
  const isNew = (x: Task) => reports[x.id]?.steps.now === "given";
  const card = (x: Task) => <NextCard key={x.id} task={x} fresh={isNew(x)} lang={lang} photo={x.villaId ? photos[x.villaId] : undefined} today={today} />;

  return (
    <div className="flex flex-col gap-6">
      <header className="fl-hello">
        <div>
          <h1>{firstName ? `${greeting}, ${firstName}` : t.tasksToday}</h1>
          <p>{fieldDay(today, lang)}</p>
        </div>
        {!(guard && tasks.length === 0) && <span className="fl-count" aria-label={`${finished.length} / ${line.length + finished.length} ${t.done}`}>
          <b>{finished.length}</b>/{line.length + finished.length}
          <small>{t.done}</small>
        </span>}
      </header>

      {guard && <GateList lang={lang} />}

      {lead ? (
        <article className="fl-lead" style={bg(lead.villaId ? photos[lead.villaId] : undefined)}>
          <div className="tag">
            {lead.priority === "urgent" && <em>{t.urgent}</em>}
            {lead.scheduledFor && lead.scheduledFor < today && <em>{t.late}</em>}
            <span>{isNew(lead) ? t.isNew : t.now}</span>
          </div>
          <h2>{lead.villaCode ?? fieldPhrase(lang, lead.title)}</h2>
          {(lead.villaCode || lead.projectName) && <p>{lead.villaCode ? fieldPhrase(lang, lead.title) : lead.projectName}</p>}
          <Hours task={lead} />
          {villa(lead.villaId) && <VillaVisit villa={villa(lead.villaId)!} lang={lang} />}
          <Link href={hrefOf(lead)} className="fl-big">
            {lead.status === "in_progress" ? t.goOn : t.open}
          </Link>
        </article>
      ) : guard ? null : (
        <p className="fl-empty">{finished.length > 0 ? t.allDone : t.noTasks}</p>
      )}

      {rest.length > 0 && (
        <section>
          <h2 className="field-group">
            {t.next} <span>{rest.length}</span>
          </h2>
          <div className="fl-list">{rest.map(card)}</div>
        </section>
      )}
      <DayMap tasks={line} />
      {upcoming.length > 0 && (
        <section>
          <h2 className="field-group">
            {upcoming.every((x) => x.scheduledFor === addDaysIso(today, 1)) ? t.tomorrow : t.later} <span>{upcoming.length}</span>
          </h2>
          <div className="fl-list">{upcoming.slice(0, 12).map(card)}</div>
        </section>
      )}
      {finished.length > 0 && (
        <section>
          <h2 className="field-group">
            {t.finished} <span>{finished.length}</span>
          </h2>
          <div className="fl-list">{finished.map(card)}</div>
        </section>
      )}
      <Link href="/field/report" className="fl-report">
        <TriangleAlert aria-hidden />
        {t.report}
      </Link>
    </div>
  );
}

type Task = WithSource<OperationTaskRow>;
const rank = (t: Task) => (t.status === "in_progress" ? 0 : t.priority === "urgent" ? 1 : 2);
const byHour = (a: Task, b: Task) => startOf(a) - startOf(b) || a.id.localeCompare(b.id);
const startOf = (t: Task) => (t.dueAt ? Date.parse(t.dueAt) - (t.estimatedMinutes ?? 0) * 60_000 : t.scheduledFor ? Date.parse(`${t.scheduledFor}T12:00:00Z`) : Infinity);
const hrefOf = (t: Task) => (t.source === "db" ? `/field/tasks/${t.id}` : "/field/tasks/demo");
const bg = (url?: string) => (url ? { backgroundImage: `url(${JSON.stringify(url)})` } : undefined);
const fieldDay = (iso: string, lang: FieldLang) =>
  new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

function Hours({ task }: { task: Task }) {
  const h = taskHours(task);
  return h && <p className="hours">{`${h.start} – ${h.end}`}</p>;
}

function NextCard({ task, fresh, lang, photo, today }: { task: Task; fresh: boolean; lang: FieldLang; photo?: string; today: string }) {
  const h = taskHours(task);
  const done = !isOpenStatus(task.status) || task.status === "needs_review";
  return (
    <Link href={hrefOf(task)} className="fl-next" data-done={done ? "" : undefined}>
      <span className="pic" style={bg(photo)}>
        {done ? <Check aria-hidden /> : fresh && <em>{fieldWords(lang).isNew}</em>}
      </span>
      <span className="txt">
        <b>{task.villaCode ?? fieldPhrase(lang, task.title)}</b>
        {(task.villaCode || task.projectName) && <small>{task.villaCode ? fieldPhrase(lang, task.title) : task.projectName}</small>}
      </span>
      {!done && (
        <span className="at">
          {task.scheduledFor && task.scheduledFor !== today && <small>{new Intl.DateTimeFormat(lang === "id" ? "id-ID" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${task.scheduledFor}T00:00:00Z`))}</small>}
          {h?.start}
        </span>
      )}
    </Link>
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
