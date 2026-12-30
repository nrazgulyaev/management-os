"use client";

import { ActButton } from "@/components/finance/finance-form";
import {
  acceptMaintenanceWindowSuggestionAction,
  acknowledgeRiskEventAction,
  archiveVillaMaintenancePlanAction,
  generateDueMaintenanceTasksAction,
  generateMaintenanceTaskFromPlanAction,
  pauseVillaMaintenancePlanAction,
  resolveRiskEventAction,
  resumeVillaMaintenancePlanAction,
  setMaintenanceTemplateStatusAction,
  suggestMaintenanceWindowsAction,
} from "@/features/maintenance-intelligence/actions";
import { scanMaintenanceRisksServerAction } from "@/features/maintenance-intelligence/risk-actions";
import type { ActionResult } from "@/features/projects/actions";

type Act = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

export async function send(act: Act, values: Record<string, string | number | boolean> = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, String(v));
  const res = await act(null, fd);
  return res.ok ? ({ ok: true } as const) : { ok: false as const, error: res.error ?? "That did not work. Try again." };
}

const QUIET = "btn btn-ghost";

export const AllTasksButton = ({ count }: { count: number }) => (
  <ActButton label="Make all tasks" busyLabel="Making…" className="btn" sure={`Make ${count} ${count === 1 ? "task" : "tasks"} for the service that is due?`} act={() => send(generateDueMaintenanceTasksAction)} />
);

export const TakeTimeButton = ({ id, label, main }: { id: string; label: string; main?: boolean }) => (
  <ActButton label={label} busyLabel="Making a task…" className={main ? "btn btn-primary" : "btn btn-sm"} act={() => send(acceptMaintenanceWindowSuggestionAction, { id })} />
);

export function FindTimeButton({ planId, again, main }: { planId: string; again?: boolean; main?: boolean }) {
  return (
    <ActButton
      label={again ? "Look again" : "Find a good time"}
      busyLabel="Looking…"
      className={main ? "btn btn-primary" : "btn"}
      act={async () => {
        const fd = new FormData();
        fd.set("planId", planId);
        fd.set("horizonDays", "14");
        const res = await suggestMaintenanceWindowsAction(null, fd);
        if (!res.ok) return { ok: false, error: res.error ?? "That did not work. Try again." };
        return res.suggestions ? { ok: true } : { ok: false, error: "The villa is busy for two weeks. Make a task and agree on an hour with the guest." };
      }}
    />
  );
}

export const MakeTaskButton = ({ planId, day }: { planId: string; day: string }) => (
  <ActButton label="Make a task" busyLabel="Making…" className={QUIET} sure={`Make a task for ${day}?`} act={() => send(generateMaintenanceTaskFromPlanAction, { planId })} />
);

export const PauseButton = ({ id }: { id: string }) => (
  <ActButton label="Pause" className={QUIET} sure="Pause this plan? No tasks appear until you start it again." act={() => send(pauseVillaMaintenancePlanAction, { id })} />
);
export const StartAgainButton = ({ id, small }: { id: string; small?: boolean }) => (
  <ActButton label="Start again" className={small ? "btn btn-sm" : "btn btn-primary"} act={() => send(resumeVillaMaintenancePlanAction, { id })} />
);
export const RemovePlanButton = ({ id }: { id: string }) => (
  <ActButton label="Remove" busyLabel="Removing…" className={QUIET} sure="Remove this plan? You can bring it back from the list." act={() => send(archiveVillaMaintenancePlanAction, { id })} />
);

export const CheckNowButton = () => <ActButton label="Check now" busyLabel="Checking…" className="btn btn-primary" act={() => send(scanMaintenanceRisksServerAction)} />;
export const OnItButton = ({ id }: { id: string }) => <ActButton label="I am on it" className="btn btn-sm" act={() => send(acknowledgeRiskEventAction, { id })} />;
export const SolvedButton = ({ id }: { id: string }) => <ActButton label="Done" act={() => send(resolveRiskEventAction, { id })} />;

export const KindStatusButton = ({ id, off }: { id: string; off: boolean }) => (
  <ActButton
    label={off ? "Use again" : "Remove"}
    sure={off ? undefined : "Remove this kind of service? Plans that already use it go on."}
    act={() => send(setMaintenanceTemplateStatusAction, { id, status: off ? "active" : "archived" })}
  />
);
