"use client";

import * as React from "react";
import { useActionState } from "react";
import { useRouter } from "next/navigation";
import { activateAutomationAction, addRecipeAction } from "@/features/guest-journey/automation-actions";
import { archiveGuestJourneyRuleAction, pauseGuestJourneyRuleAction } from "@/features/guest-journey/actions";
import { setBookingAutomationRuleStatusAction } from "@/features/booking-automation/actions";

const ACTIONS = {
  activate: activateAutomationAction,
  pause: pauseGuestJourneyRuleAction,
  archive: archiveGuestJourneyRuleAction,
  recipe: addRecipeAction,
  taskRule: setBookingAutomationRuleStatusAction,
};

export function AutomationButton({ kind, fields, label, primary }: { kind: keyof typeof ACTIONS; fields: Record<string, string>; label: string; primary?: boolean }) {
  const router = useRouter();
  const [state, dispatch, pending] = useActionState(ACTIONS[kind], null);
  React.useEffect(() => {
    if (!state?.ok) return;
    if (state.redirectTo) router.push(state.redirectTo);
    else router.refresh();
  }, [state, router]);
  return (
    <form action={dispatch} className="inline-flex flex-col items-start gap-1">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" disabled={pending} className={`btn min-h-11 ${primary ? "btn-accent" : "btn-secondary"}`}>
        {pending ? "Working…" : label}
      </button>
      {state && !state.ok && (
        <span role="alert" className="text-xs text-danger">
          {state.error}
        </span>
      )}
    </form>
  );
}
