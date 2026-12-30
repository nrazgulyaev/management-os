import type { CleaningReport } from "@/features/operations/cleaning-report";
import type { Step } from "@/features/operations/cleaning-report-pure";
import type { TurnoverCard } from "@/components/operations/turnover-board";

export const clock = (d: Date | null) => (d ? new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16) : null);

const WORDS: Record<Step, string> = {
  given: "Not taken yet",
  accepted: "Taken by the cleaner",
  on_way: "On the way",
  started: "Cleaning",
  finished: "Finished",
  checked: "Checked",
};
const DONE: Record<Step, number> = { given: 0, accepted: 1, on_way: 2, started: 3, finished: 4, checked: 4 };

/** The cleaner's part of a card on the turnover board. */
export function cardWork(taskId: string, r: CleaningReport): TurnoverCard["work"] {
  const s = r.steps;
  const last = r.notes[0];
  return {
    href: `/dashboard/operations/tasks/${taskId}`,
    words: !s.now ? "No cleaner" : s.silent ? "Not taken, call the cleaner" : WORDS[s.now],
    time: clock(s.at),
    done: s.now ? DONE[s.now] : 0,
    silent: s.silent,
    photos: r.photos.length,
    look: [...new Set(r.photos.filter((p) => p.verdict === "look" && p.finding).map((p) => p.finding!))].slice(0, 2),
    note: last ? (last.bodyEn ?? last.body) : null,
  };
}
