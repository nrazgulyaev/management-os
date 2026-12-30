import type { Tone } from "@/components/dashboard/work-page";
import type { AgentLiveStatus } from "@/features/ai-agents/agent-config-keys";

export const CAN: Record<AgentLiveStatus, { label: string; tone: Tone }> = {
  live: { label: "Works", tone: "ok" },
  dry_run: { label: "Practice only", tone: "warn" },
  no_key: { label: "No AI account", tone: "danger" },
  not_in_plan: { label: "Not in your plan", tone: "quiet" },
  off: { label: "Switched off", tone: "quiet" },
};

const OK = { label: "Done", tone: "ok" } as const;
const FAILED = { label: "Did not work", tone: "danger" } as const;
const ENDED: Record<string, { label: string; tone: Tone }> = {
  succeeded: OK,
  success: OK,
  completed: OK,
  fallback: { label: "Done without AI", tone: "quiet" },
  dry_run: { label: "Practice", tone: "quiet" },
  skipped: { label: "Skipped", tone: "quiet" },
  running: { label: "Working on it", tone: "warn" },
  blocked: { label: "Not allowed", tone: "warn" },
  budget_exceeded: { label: "Limit used up", tone: "warn" },
  failed: FAILED,
  error: FAILED,
};
export const ended = (status: string) => ENDED[status] ?? { label: "Unknown", tone: "quiet" as const };

/** Small sums matter here: a question costs less than a cent. */
export function dollars(value: number): string {
  if (value === 0) return "$0";
  if (value < 0.01) return "under 1 cent";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const answers = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "answer" : "answers"}`;

/** What was asked. Null when only the system's own marks were saved. */
export function asked(input: string | null): string | null {
  if (!input || /^(\[|prompt\()/.test(input)) return null;
  if (input.startsWith("Test run:")) return "A test question";
  return input.replace(/^Chat: /, "");
}

/** What came out, without the marks and the raw data some answers are saved in. */
export function came(output: string | null): string | null {
  if (!output || output.startsWith("[")) return null;
  if (!output.trimStart().startsWith("{")) return output;
  const told = /"(?:executiveSummary|summary|answer|text)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(output);
  return told ? told[1].replace(/\\n/g, " ").replace(/\\"/g, '"') : null;
}

export const RISK: Record<string, { label: string; tone: Tone }> = {
  normal: { label: "Calm", tone: "ok" },
  elevated: { label: "Worth a look", tone: "warn" },
  high: { label: "Needs you today", tone: "danger" },
};
