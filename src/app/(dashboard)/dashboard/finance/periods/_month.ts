import type { Tone } from "@/components/dashboard/work-page";
import { isStatementCancelled, isStatementOut } from "@/components/finance/statement-words";
import { addMonths } from "@/features/finance/month-pure";
import type { OwnerStatementRow, PeriodRow } from "@/features/finance/services";
import { baliDate } from "@/lib/stay-dates";

export const MONTH_STATE: Record<PeriodRow["status"], { tone: Tone; words: string }> = {
  open: { tone: "ok", words: "Open" },
  closing: { tone: "warn", words: "Being closed" },
  closed: { tone: "quiet", words: "Closed" },
  locked: { tone: "quiet", words: "Locked for good" },
};

/** Statements that still count: cancelled ones and those replaced by a new one are left out. */
export const liveStatements = (all: OwnerStatementRow[], periodId: string) => all.filter((s) => s.periodId === periodId && !isStatementCancelled(s.status) && s.ownerState !== "superseded");
const disputed = (s: OwnerStatementRow) => s.ownerState === "disputed" || (s.status as string) === "disputed";
export const sentOf = (list: OwnerStatementRow[]) => list.filter((s) => isStatementOut(s.status) || disputed(s)).length;

/** What still has to happen with the statements of a month before it is closed, or null. */
export function leftToDo(list: OwnerStatementRow[]): string | null {
  const unsent = list.length - sentOf(list);
  const talks = list.filter(disputed).length;
  const parts = [unsent > 0 && `${unsent} of ${list.length} statements ${unsent === 1 ? "is" : "are"} not sent yet`, talks > 0 && `${talks} ${talks === 1 ? "is" : "are"} disputed by the owner`].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

/** Months that can still be added, and the one most likely wanted. */
export function freeMonths(periods: PeriodRow[]) {
  const now = baliDate().slice(0, 7);
  const taken = new Set(periods.map((p) => p.periodStart.slice(0, 7)));
  const months = Array.from({ length: 19 }, (_, i) => addMonths(now, 6 - i)).filter((m) => !taken.has(m));
  const latest = [...taken].sort().at(-1);
  const next = latest ? addMonths(latest, 1) : now;
  return { months, first: months.includes(next) ? next : (months[0] ?? now) };
}
