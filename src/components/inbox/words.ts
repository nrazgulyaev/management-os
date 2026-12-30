import type { Tone } from "@/components/dashboard/work-page";
import { slaTone } from "@/features/inbox/inbox-pure";

const TONE: Record<ReturnType<typeof slaTone>, Tone> = { ok: "ok", warn: "warn", danger: "danger", none: "quiet" };

function wait(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${Math.max(1, min)} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

/** What a conversation in the list needs now. */
export function talkState(i: { status: string; slaAgeMs: number | null; needsHuman?: boolean; assignedToName: string | null }): { label: string; tone: Tone } {
  if (i.status === "closed") return { label: "Closed", tone: "quiet" };
  if (i.status === "snoozed") return { label: "Later", tone: "quiet" };
  if (i.slaAgeMs !== null) return { label: `${i.needsHuman ? "Asks for a person" : "Waits"}, ${wait(i.slaAgeMs)}`, tone: TONE[slaTone(i.slaAgeMs)] };
  return { label: i.assignedToName ? `With ${i.assignedToName}` : "Answered", tone: "quiet" };
}

export const SENT: Record<string, string> = { failed: "Not sent", pending: "Waits to be sent", scheduled: "Goes later", cancelled: "Cancelled" };
