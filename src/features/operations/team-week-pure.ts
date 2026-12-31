import { stayDay } from "@/lib/stay-dates";
import type { CareBoard } from "@/features/villa-care/board";

/** What the team cannot manage in the coming days, in words. Pure. */

export interface PersonDay {
  date: string;
  off: boolean;
  /** Minutes: given out already, and what the plan would add. */
  planned: number;
  suggested: number;
  visits: number;
  over: boolean;
}

export interface PersonWeek {
  id: string;
  name: string;
  role: "cleaner" | "keeper";
  days: PersonDay[];
}

export interface CleaningDay {
  date: string;
  late: { villa: string; ready: Date; guest: Date }[];
  waiting: { villa: string; taskId: string | null }[];
  over: { name: string; why: "full" | "off"; villas: number }[];
}

export interface TeamWarning {
  /** The same trouble has the same key. */
  key: string;
  date: string | null;
  urgent: boolean;
  title: string;
  lines: string[];
  fix: { kind: "arrange"; visits: number } | { kind: "move"; tasks: { id: string; villa: string }[] } | null;
}

const hhmm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);
export const dayName = (iso: string) => `${new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}, ${stayDay(iso)}`;
export const hours = (minutes: number) => `${Math.round(minutes / 6) / 10} h`.replace(".0 ", " ");
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function teamWarnings(cleaning: CleaningDay[], board: Pick<CareBoard, "visits" | "team">): TeamWarning[] {
  const out: TeamWarning[] = [];
  for (const d of cleaning) {
    if (d.late.length + d.waiting.length + d.over.length === 0) continue;
    const tasks = d.waiting.flatMap((w) => (w.taskId ? [{ id: w.taskId, villa: w.villa }] : []));
    out.push({
      key: `${d.date}:${d.late.length}:${d.waiting.length}:${d.over.length}`,
      date: d.date,
      urgent: d.late.length > 0,
      title: `${dayName(d.date)}: ${d.late.length > 0 ? `${many(d.late.length, "villa")} will not be ready for the guest` : "more cleaning than the team does in a day"}`,
      lines: [
        ...d.late.map((l) => `${l.villa} is ready at ${hhmm(l.ready)}, the guest comes at ${hhmm(l.guest)}.`),
        ...d.over.map((o) => (o.why === "off" ? `${o.name} has a day off and ${many(o.villas, "villa")} to clean.` : `${o.name} has ${many(o.villas, "villa")}, more than fits in the day.`)),
        ...(d.waiting.length > 0 ? [`Nobody has room for ${d.waiting.map((w) => w.villa).join(", ")}. No guest arrives there, so it can wait.`] : []),
      ],
      fix: tasks.length > 0 ? { kind: "move", tasks } : null,
    });
  }

  const wrong = board.visits.filter((v) => v.clash && v.clash.why !== "guests");
  if (wrong.length > 0) {
    const days = [...new Set(wrong.map((v) => v.date))].sort();
    const homeless = wrong.filter((v) => !v.clash!.to).length;
    out.push({
      key: `visits:${days[0]}:${wrong.length}`,
      date: days[0]!,
      urgent: false,
      title: `${many(wrong.length, "planned visit")} ${wrong.length === 1 ? "does" : "do"} not fit in a day of work`,
      lines: [
        ...days.slice(0, 3).map((day) => {
          const all = board.visits.filter((v) => v.date === day && v.state === "planned").length;
          const off = wrong.some((v) => v.date === day && v.clash!.why === "off");
          return `${dayName(day)}: ${many(all, "visit")} planned, ${off ? "and it is a day off" : `${wrong.filter((v) => v.date === day).length} too many`}.`;
        }),
        ...(days.length > 3 ? [`And ${many(days.length - 3, "more day", "more days")}.`] : []),
        ...(homeless > 0 ? [`${many(homeless, "visit")} ${homeless === 1 ? "has" : "have"} no other day in the next two months.`] : []),
      ],
      fix: wrong.length > homeless ? { kind: "arrange", visits: board.visits.filter((v) => v.clash?.to).length } : null,
    });
  }

  const t = board.team;
  if (t && t.people.length > 0 && t.need > t.have) {
    out.push({
      key: `week:${Math.round((t.need - t.have) / 60)}`,
      date: null,
      urgent: false,
      title: `Pools, gardens and common areas need ${hours(t.need)} a week, there are ${hours(t.have)}`,
      lines: ["Visits will come later than the rules ask. Make them shorter or rarer below, or add a person."],
      fix: null,
    });
  }
  return out;
}
