/** Manager's desk — pure rules. No I/O. */

/** `clean` and `none` need nothing from the manager; the rest are not ready for a guest. */
export type CleaningState = "clean" | "none" | "pending" | "not_planned" | "flagged" | "blocked";

export function cleaningState(f: {
  readiness: string | null;
  turnoverStatus: string | null;
  openTask: boolean;
  taskDone: boolean;
  departureToday: boolean;
}): CleaningState {
  if (f.readiness === "out_of_order" || f.readiness === "maintenance_block") return "blocked";
  // The board and the tasks are two records of the same work: either one saying "done" counts.
  if (f.turnoverStatus === "done") return "clean";
  if (f.openTask) return "pending";
  if (f.taskDone) return "clean";
  if (f.turnoverStatus) return "pending";
  if (f.departureToday) return "not_planned";
  // The readiness flag is set by hand, so it only counts when nothing newer says otherwise.
  if (f.readiness === "dirty" || f.readiness === "cleaning" || f.readiness === "inspection") return "flagged";
  return "none";
}

export const notReady = (s: CleaningState) => s !== "clean" && s !== "none";

/**
 * Urgent sections first, then what could not be loaded, then work to do, then
 * the empty ones. Equal ranks keep the order given.
 */
export function orderSections<T extends { urgent: boolean; failed: boolean; todo: number }>(sections: T[]): T[] {
  const rank = (s: T) => (s.urgent ? 0 : s.failed ? 1 : s.todo > 0 ? 2 : 3);
  return [...sections].sort((a, b) => rank(a) - rank(b));
}
