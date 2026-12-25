import { nightsBetween } from "@/lib/stay-dates";

/** Tasks by the day they are due. Pure: the caller gives today's date in Bali. */

export const isTaskDone = (status: string) => status === "completed" || status === "approved";
const isClosed = (status: string) => isTaskDone(status) || status === "cancelled";

export type TaskGroupId = "late" | "today" | "tomorrow" | "later" | "undated" | "closed";

const TITLES: Record<TaskGroupId, string> = {
  late: "Should be done already",
  today: "Today",
  tomorrow: "Tomorrow",
  later: "Later",
  undated: "No day set",
  closed: "Done and cancelled",
};

export function taskGroup(t: { status: string; scheduledFor: string | null }, today: string): TaskGroupId {
  const day = t.scheduledFor?.slice(0, 10) ?? null;
  // What was finished today stays with today's work.
  if (isClosed(t.status)) return day === today && isTaskDone(t.status) ? "today" : "closed";
  if (!day) return "undated";
  const ahead = nightsBetween(today, day);
  return ahead < 0 ? "late" : ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : "later";
}

export function groupTasks<T extends { status: string; scheduledFor: string | null }>(tasks: T[], today: string) {
  return (Object.keys(TITLES) as TaskGroupId[])
    .map((id) => ({ id, title: TITLES[id], tasks: tasks.filter((t) => taskGroup(t, today) === id) }))
    .filter((g) => g.tasks.length > 0)
    .map((g) => ({
      ...g,
      // Open work first, then what is done; closed work newest first.
      tasks:
        g.id === "closed"
          ? [...g.tasks].sort((a, b) => (b.scheduledFor ?? "").localeCompare(a.scheduledFor ?? ""))
          : [...g.tasks].sort((a, b) => Number(isTaskDone(a.status)) - Number(isTaskDone(b.status))),
    }));
}
