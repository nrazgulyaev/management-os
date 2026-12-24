import { showDate } from "@/lib/display";
import Link from "next/link";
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

export const metadata = { title: "Operations · Preventive calendar" };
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

function chipClass(o: Occurrence): string {
  if (o.overdue) return "bg-[var(--danger-bg,#F8E3DC)] text-[var(--danger,#A8341C)]";
  if (o.item.priority === "high" || o.item.priority === "urgent")
    return "bg-[var(--warn-bg,#F8EDD5)] text-[var(--warn,#8A5A00)]";
  return o.item.source === "plan"
    ? "bg-[var(--surface-2,#F5F1E8)] text-ink-2"
    : "bg-[var(--accent-bg,#E4F1E9)] text-[var(--accent,#16402F)]";
}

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

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/operations">Operations</Link> /{" "}
            <Link href="/dashboard/operations/preventive">Preventive</Link> /{" "}
            <span>Calendar</span>
          </div>
          <h1>Preventive calendar</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Upcoming services projected from active preventive schedules and
            villa maintenance plans. Tasks are created by the scheduler when
            each date comes due.
          </p>
        </div>
        <div className="actions">
          <div className="flex gap-2 items-center">
            <Link className="btn btn-ghost" href={q(shiftMonth(month, -1))}>
              Prev
            </Link>
            <Link className="btn btn-ghost" href={q(today.slice(0, 7))}>
              Today
            </Link>
            <Link className="btn btn-ghost" href={q(shiftMonth(month, 1))}>
              Next
            </Link>
          </div>
        </div>
      </div>
      <DbStatusNotice />

      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        <strong className="text-[15px]">{monthLabel(month)}</strong>
        <span className="text-ink-3">
          {inMonth.length} due this month
          {overdueCount > 0 ? ` · ${overdueCount} overdue` : ""}
        </span>
        <span className="flex gap-2 ml-auto">
          {(["all", "schedule", "plan"] as const).map((s) => (
            <Link
              key={s}
              href={q(month, s)}
              className={`px-2 py-1 rounded ${s === source ? "bg-[var(--surface-2,#F5F1E8)] font-medium" : "text-ink-3"}`}
            >
              {s === "all" ? "All" : s === "schedule" ? "Schedules" : "Villa plans"}
            </Link>
          ))}
        </span>
      </div>

      <div className="border border-[var(--line,#E5E0D3)] rounded-lg overflow-hidden">
        <div className="grid grid-cols-7 bg-[var(--surface-2,#FAF7F0)] text-[12px] text-ink-3">
          {WEEKDAYS.map((d) => (
            <div key={d} className="px-2 py-1.5">
              {d}
            </div>
          ))}
        </div>
        {weeks.map((w) => (
          <div key={w[0]} className="grid grid-cols-7 border-t border-[var(--line,#E5E0D3)]">
            {w.map((d) => {
              const list = byDay.get(d) ?? [];
              const outside = !d.startsWith(month);
              return (
                <div
                  key={d}
                  className={`min-h-[96px] p-1.5 border-l first:border-l-0 border-[var(--line,#E5E0D3)] ${outside ? "opacity-50" : ""}`}
                >
                  <div
                    className={`text-[12px] mb-1 ${d === today ? "font-semibold text-[var(--accent,#16402F)]" : "text-ink-3"}`}
                  >
                    {Number(d.slice(8))}
                  </div>
                  <div className="flex flex-col gap-1">
                    {list.slice(0, MAX_PER_DAY).map((o) => (
                      <Link
                        key={`${o.item.source}-${o.item.id}-${o.date}`}
                        href={o.item.href}
                        title={`${o.item.name}${o.item.villaCode ? ` · ${o.item.villaCode}` : ""}${o.overdue ? ` · overdue since ${o.item.nextDue}` : ""}`}
                        className={`block truncate rounded px-1.5 py-0.5 text-[11px] ${chipClass(o)}`}
                      >
                        {o.item.villaCode ? `${o.item.villaCode} · ` : ""}
                        {o.item.name}
                      </Link>
                    ))}
                    {list.length > MAX_PER_DAY ? (
                      <span className="text-[11px] text-ink-3 px-1.5">
                        +{list.length - MAX_PER_DAY} more
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {inMonth.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h2 className="text-[14px] font-medium">This month</h2>
          <table className="w-full text-[13px]">
            <thead className="text-ink-3 text-left">
              <tr>
                <th className="py-1">Date</th>
                <th>Item</th>
                <th>Villa / project</th>
                <th>Frequency</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {inMonth.map((o) => (
                <tr
                  key={`${o.item.source}-${o.item.id}-${o.date}`}
                  className="border-t border-[var(--line,#E5E0D3)]"
                >
                  <td className="py-1.5 whitespace-nowrap">
                    {showDate(o.date)}
                    {o.overdue ? (
                      <span className="ml-2 text-[var(--danger,#A8341C)]">
                        overdue since {o.item.nextDue}
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <Link href={o.item.href} className="hover:underline">
                      {o.item.name}
                    </Link>
                  </td>
                  <td className="text-ink-3">
                    {[o.item.villaCode, o.item.projectName].filter(Boolean).join(" · ") || "—"}
                  </td>
                  <td className="text-ink-3">
                    {o.item.frequency}
                    {o.item.frequency === "custom" && o.item.intervalDays
                      ? ` (${o.item.intervalDays}d)`
                      : ""}
                  </td>
                  <td className="text-ink-3">
                    {o.item.source === "plan" ? "Villa plan" : "Schedule"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[13px] text-ink-3">Nothing scheduled this month.</p>
      )}
    </div>
  );
}
