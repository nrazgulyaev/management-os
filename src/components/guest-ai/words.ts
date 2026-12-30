import type { Tone } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";

/** Guest chats in plain words. Keys are the ones the server knows, see features/guest-ai-concierge/handoff-pure.ts. */

export const ASKS: Record<string, string> = {
  ask_human: "Asked for a person",
  report_problem: "Something is broken",
  emergency_concern: "Emergency",
  service_question: "Wants a service",
  ai_refusal_followup: "The assistant could not help",
};
export const askSaid = (type: string) => ASKS[type] ?? humanize(type);

export const ASK_STATE: Record<string, { label: string; tone: Tone }> = {
  created: { label: "Waits for us", tone: "warn" },
  linked_to_request: { label: "Waits for us", tone: "warn" },
  acknowledged: { label: "We are on it", tone: "ok" },
  resolved: { label: "Done", tone: "quiet" },
  cancelled: { label: "Taken back", tone: "quiet" },
};

/** An open urgent request is the one thing that must not look like the others. */
export function askState(row: { status: string; priority: string }): { label: string; tone: Tone } {
  const state = ASK_STATE[row.status] ?? { label: humanize(row.status), tone: "quiet" as Tone };
  return isOpen(row.status) && row.priority === "urgent" ? { label: `Urgent, ${state.label.toLowerCase()}`, tone: "danger" } : state;
}

export const isOpen = (status: string) => status !== "resolved" && status !== "cancelled";

export const PRIORITY: Record<string, string> = { low: "Can wait", normal: "Usual", high: "Important", urgent: "Urgent" };

/** What the assistant did when it did not simply answer. */
export const ANSWERS: Record<string, string> = {
  refused: "The assistant did not answer this one",
  redacted: "Private details were hidden",
  error: "The answer did not come",
};

export const FILE_STATE: Record<string, string> = {
  pending: "Being checked",
  stripped: "Ready",
  not_required: "Ready",
  warning: "Ready, look at it first",
  failed: "Not checked, hidden from the guest",
};

/** Seconds as people say them. */
export function tookSaid(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "No data yet";
  if (seconds < 60) return "Under a minute";
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "1 day" : `${d} days`;
}
