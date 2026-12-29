import { computeSlaStatus, type TicketPriority } from "./sla";

/** How a repair ticket reads on screen: its state, its deadline, and the group it falls into. */

export type RepairTone = "ok" | "warn" | "danger" | "quiet";

const STATE: Record<string, { label: string; tone: RepairTone }> = {
  open: { label: "New", tone: "danger" },
  triaged: { label: "Sorted", tone: "warn" },
  scheduled: { label: "Planned", tone: "warn" },
  waiting_parts: { label: "Waiting for parts", tone: "warn" },
  in_progress: { label: "In work", tone: "ok" },
  resolved: { label: "Fixed", tone: "quiet" },
  closed: { label: "Closed", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
};

const DONE = new Set(["resolved", "closed", "cancelled"]);

export const isRepairDone = (status: string) => DONE.has(status);

export function repairState(status: string): { label: string; tone: RepairTone } {
  return STATE[status] ?? { label: status.replace(/_/g, " "), tone: "quiet" };
}

const HOUR = 3_600_000;

function span(ms: number): string {
  const hours = Math.max(1, Math.round(Math.abs(ms) / HOUR));
  if (hours < 48) return hours === 1 ? "1 hour" : `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

export interface RepairDeadline {
  late: boolean;
  /** 0 to 1: how much of the allowed time is gone. */
  share: number;
  dueAt: string;
  label: string;
}

/** Null once the ticket is done: nobody is waiting any more. */
export function repairDeadline(t: { status: string; severity: string; reportedAt: string }, now = new Date()): RepairDeadline | null {
  if (isRepairDone(t.status)) return null;
  const sla = computeSlaStatus({ priority: t.severity as TicketPriority, openedAt: t.reportedAt, now });
  if (!Number.isFinite(sla.remainingMs)) return null;
  const late = sla.remainingMs < 0;
  return {
    late,
    share: Math.min(1, Math.max(0, sla.pct / 100)),
    dueAt: new Date(now.getTime() + sla.remainingMs).toISOString(),
    label: late ? `${span(sla.remainingMs)} late` : `${span(sla.remainingMs)} left`,
  };
}

export type RepairGroupId = "late" | "open" | "done";

export function groupRepairs<T extends { status: string; severity: string; reportedAt: string }>(tickets: T[], now = new Date()) {
  const groups: { id: RepairGroupId; label: string; tickets: T[] }[] = [
    { id: "late", label: "Past the deadline", tickets: [] },
    { id: "open", label: "In time", tickets: [] },
    { id: "done", label: "Fixed and closed", tickets: [] },
  ];
  for (const t of tickets) {
    const id = isRepairDone(t.status) ? "done" : repairDeadline(t, now)?.late ? "late" : "open";
    groups.find((g) => g.id === id)!.tickets.push(t);
  }
  return groups.filter((g) => g.tickets.length > 0);
}
