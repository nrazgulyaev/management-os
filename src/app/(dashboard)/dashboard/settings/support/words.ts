import type { Tone } from "@/components/dashboard/work-page";

export const THREAD_STATE: Record<string, { label: string; tone: Tone }> = {
  open: { label: "We are on it", tone: "warn" },
  pending: { label: "Answered, your turn", tone: "ok" },
  closed: { label: "Finished", tone: "quiet" },
};

export const PRIORITY_WORDS: Record<string, string> = {
  normal: "Can wait a day",
  high: "Important",
  urgent: "Work has stopped",
};
