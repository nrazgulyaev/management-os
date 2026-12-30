"use client";

import { useActionState } from "react";
import {
  archiveGuestJourneyRuleAction,
  dismissGuestJourneySuggestionAdminAction,
  pauseGuestJourneyRuleAction,
  refreshOwnerVisibleEventsAction,
  resumeGuestJourneyRuleAction,
  runDueJourneyRulesAction,
  runReviewRequestsAction,
} from "@/features/guest-journey/actions";

export function RunDueJourneyButton() {
  const [state, dispatch] = useActionState(runDueJourneyRulesAction, null);
  return (
    <form action={dispatch} className="inline-flex items-center gap-2">
      <button
        type="submit"
        className="h-9 px-4 rounded-full bg-accent text-ink-inverse text-xs font-medium hover:bg-accent/90"
      >
        Run due rules now
      </button>
      {state?.ok && (
        <span className="text-xs text-success">
          executed {state.executed ?? 0} · skipped {state.skipped ?? 0} ·
          failed {state.failed ?? 0}
        </span>
      )}
      {state && !state.ok && (
        <span className="text-xs text-danger">{state.error}</span>
      )}
    </form>
  );
}

export function RunReviewRequestsButton() {
  const [state, dispatch] = useActionState(runReviewRequestsAction, null);
  return (
    <form action={dispatch} className="inline-flex items-center gap-2">
      <button
        type="submit"
        className="h-9 px-4 rounded-full border border-line-soft text-xs hover:border-line-strong"
      >
        Sweep review requests
      </button>
      {state?.ok && (
        <span className="text-xs text-success">
          created {state.created ?? 0} · skipped {state.skipped ?? 0}
        </span>
      )}
    </form>
  );
}

export function PauseRuleButton({ id }: { id: string }) {
  const [state, dispatch] = useActionState(pauseGuestJourneyRuleAction, null);
  return (
    <form action={dispatch} className="inline-flex">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        className="text-[11px] text-ink-tertiary hover:text-ink underline-offset-4 hover:underline"
      >
        Pause
      </button>
      {state && !state.ok && (
        <span className="text-[10px] text-danger ml-2">{state.error}</span>
      )}
    </form>
  );
}

export function ResumeRuleButton({ id }: { id: string }) {
  const [state, dispatch] = useActionState(resumeGuestJourneyRuleAction, null);
  return (
    <form action={dispatch} className="inline-flex">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        className="text-[11px] text-ink hover:underline underline-offset-4"
      >
        Resume
      </button>
      {state && !state.ok && (
        <span className="text-[10px] text-danger ml-2">{state.error}</span>
      )}
    </form>
  );
}

export function ArchiveRuleButton({ id }: { id: string }) {
  const [state, dispatch] = useActionState(archiveGuestJourneyRuleAction, null);
  return (
    <form action={dispatch} className="inline-flex">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        className="text-[11px] text-ink-tertiary hover:text-danger underline-offset-4 hover:underline"
      >
        Archive
      </button>
      {state && !state.ok && (
        <span className="text-[10px] text-danger ml-2">{state.error}</span>
      )}
    </form>
  );
}

export function DismissSuggestionButton({ id }: { id: string }) {
  const [state, dispatch] = useActionState(
    dismissGuestJourneySuggestionAdminAction,
    null,
  );
  return (
    <form action={dispatch} className="inline-flex items-center">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        className="text-[11px] text-ink-tertiary hover:text-danger underline-offset-4 hover:underline"
      >
        Dismiss
      </button>
      {state && !state.ok && (
        <span className="text-[10px] text-danger ml-2">{state.error}</span>
      )}
    </form>
  );
}
