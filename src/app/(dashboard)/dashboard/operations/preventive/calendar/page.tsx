import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DateTile, StateDot, WorkCard, WorkHead, type Tone } from "@/components/dashboard/work-page";
import { everySaid } from "@/features/operations/ops-words";
import { stayDay } from "@/lib/stay-dates";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listPreventiveSchedules } from "@/features/operations/services";
import { listVillaMaintenancePlans } from "@/features/maintenance-intelligence/services";
import { todayYmd } from "@/features/operations/scheduling";
import {
  isValidMonth,
  monthGrid,
  projectOccurrences,
  shiftMonth,
  type Occurrence,
  type PreventiveItem,
} from "@/features/operations/preventive-calendar";

export const metadata = { title: "Care calendar" };
export const dynamic = "force-dynamic";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MAX_PER_DAY = 4;

function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const tone = (o: Occurrence): Tone => (o.overdue ? "danger" : o.item.priority === "high" || o.item.priority === "urgent" ? "warn" : o.item.source === "plan" ? "quiet" : "ok");

export default async function PreventiveCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; source?: string }>;
}) {
  const sp = await searchParams;
  const today = todayYmd();
  const month = isValidMonth(sp.month) ? sp.month : today.slice(0, 7);
  const source = sp.source === "schedule" || sp.source === "plan" ? sp.source : "all";
  const { weeks, first, last } = monthGrid(month);

  const [schedules, plans] = await Promise.all([
    source === "plan" ? [] : listPreventiveSchedules({ status: "active", limit: 500 }),
    source === "schedule" ? [] : listVillaMaintenancePlans({ status: "active" }),
  ]);

  const items: PreventiveItem[] = [
    ...schedules.map((s) => ({
      id: s.id,
      source: "schedule" as const,
      name: s.name,
      villaCode: s.villaCode,
      projectName: s.projectName,
      priority: s.priority,
      frequency: s.frequency,
      intervalDays: s.intervalDays,
      nextDue: String(s.nextDueOn).slice(0, 10),
      href: "/dashboard/operations/preventive",
    })),
    ...plans
      .filter((p) => p.nextDueAt)
      .map((p) => ({
        id: p.id,
        source: "plan" as const,
        name: p.planName,
        villaCode: p.villaCode,
        projectName: p.projectName,
        priority: p.priority,
        frequency: p.frequency,
        intervalDays: p.intervalDays,
        nextDue: String(p.nextDueAt).slice(0, 10),
        href: `/dashboard/maintenance-intelligence/plans/${p.id}`,
      })),
  ];

  const occurrences = projectOccurrences(items, first, last, today);
  const byDay = new Map<string, Occurrence[]>();
  for (const o of occurrences) {
    const list = byDay.get(o.date) ?? [];
    list.push(o);
    byDay.set(o.date, list);
  }
  const inMonth = occurrences.filter((o) => o.date.startsWith(month));
  const overdueCount = occurrences.filter((o) => o.overdue).length;

  const q = (m: string, s = source) =>
    `/dashboard/operations/preventive/calendar?month=${m}${s === "all" ? "" : `&source=${s}`}`;

  const SOURCES = [
    { key: "all", label: "All" },
    { key: "schedule", label: "Plans" },
    { key: "plan", label: "Villa service" },
  ] as const;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations/preventive", label: "Planned care" }} title="Care calendar" lead="Every job that repeats, on the day it is due." />
      <DbStatusNotice />
      <WorkCard
        title={monthLabel(month)}
        note={`${inMonth.length} ${inMonth.length === 1 ? "job" : "jobs"}${overdueCount > 0 ? `, ${overdueCount} late` : ""}`}
        aside={
          <>
            <nav className="work-seg" aria-label="What to show">
              {SOURCES.map((s) => (
                <Link key={s.key} href={q(month, s.key)} aria-current={s.key === source ? "page" : undefined}>
                  {s.label}
                </Link>
              ))}
            </nav>
            <nav className="work-step" aria-label="Month">
              <Link href={q(shiftMonth(month, -1))} aria-label="Month before">
                <ChevronLeft size={17} aria-hidden />
              </Link>
              <Link href={q(today.slice(0, 7))}>Today</Link>
              <Link href={q(shiftMonth(month, 1))} aria-label="Month after">
                <ChevronRight size={17} aria-hidden />
              </Link>
            </nav>
          </>
        }
      >
        <div className="care-cal">
          <div className="days" aria-hidden>
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          {weeks.flat().map((d) => {
            const list = byDay.get(d) ?? [];
            return (
              <div key={d} className="day" data-out={!d.startsWith(month) || undefined} data-today={d === today || undefined}>
                <b>{Number(d.slice(8))}</b>
                {list.slice(0, MAX_PER_DAY).map((o) => (
                  <Link key={`${o.item.source}-${o.item.id}`} href={o.item.href} data-tone={tone(o)} title={o.overdue ? `Late since ${stayDay(o.item.nextDue)}` : undefined}>
                    {o.item.name}
                    {o.item.villaCode && <small>{o.item.villaCode}</small>}
                  </Link>
                ))}
                {list.length > MAX_PER_DAY && <small>{list.length - MAX_PER_DAY} more</small>}
              </div>
            );
          })}
        </div>
      </WorkCard>
      <WorkCard title="This month" count={inMonth.length}>
        {inMonth.length === 0 ? (
          <p className="case-none">Nothing is planned this month.</p>
        ) : (
          <ul className="stays repairs">
            {inMonth.map((o) => (
              <li key={`${o.item.source}-${o.item.id}-${o.date}`}>
                <DateTile iso={o.date} tone={o.overdue ? "danger" : undefined} />
                <div className="who">
                  <Link href={o.item.href}>{o.item.name}</Link>
                  <small>{[o.item.villaCode, o.item.projectName].filter(Boolean).join(", ")}</small>
                </div>
                <div className="when">
                  <b>{everySaid(o.item.frequency, o.item.intervalDays)}</b>
                  <small>{o.item.source === "plan" ? "Villa service" : "Plan"}</small>
                </div>
                <StateDot tone={o.overdue ? "danger" : "ok"}>{o.overdue ? `Late since ${stayDay(o.item.nextDue)}` : o.date === today ? "Today" : "On time"}</StateDot>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
