"use client";

/** How the relationship with one owner is going: the risk, what to do, what it is based on. */

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { StateDot, WorkCard, type Tone } from "@/components/dashboard/work-page";
import {
  runChurnAnalysisAction,
  scheduleFounderCallAction,
  offerServiceCompAction,
  markInterventionStartedAction,
  resolveInterventionAction,
  type ChurnActionResult,
} from "@/features/owners/churn-actions";
import type { OwnerChurnView } from "@/features/owners/retention-churn-service";
import type { InterventionKind } from "@/features/owners/retention-churn";
import { APP_TIME_ZONE } from "@/lib/timezone";

const BAND: Record<"ok" | "watch" | "flag", { tone: Tone; words: string }> = {
  ok: { tone: "ok", words: "All good" },
  watch: { tone: "warn", words: "Keep an eye on it" },
  flag: { tone: "danger", words: "Needs attention" },
};

const SIGNAL_TONE: Record<"neutral" | "warn" | "danger", Tone> = { neutral: "quiet", warn: "warn", danger: "danger" };

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-GB", { timeZone: APP_TIME_ZONE, year: "numeric", month: "short", day: "numeric" });
}

/** Generic form-action button bound to a churn action. */
function ActionButton({
  action,
  ownerId,
  label,
  variant = "secondary",
}: {
  action: (
    prev: ChurnActionResult | null,
    fd: FormData,
  ) => Promise<ChurnActionResult>;
  ownerId: string;
  label: string;
  variant?: "primary" | "secondary" | "accent";
}) {
  const [state, dispatch, pending] = useActionState(action, null);
  return (
    <form action={dispatch} className="inline-flex flex-col gap-1 items-start">
      <input type="hidden" name="ownerId" value={ownerId} />
      <Button type="submit" variant={variant} size="sm" disabled={pending}>
        {pending ? "Working…" : label}
      </Button>
      {state?.ok && <span className="text-sm text-success">{state.message}</span>}
      {state && !state.ok && (
        <span className="text-sm text-danger">{state.error}</span>
      )}
    </form>
  );
}

const INTERVENTION_ACTION: Record<
  InterventionKind,
  {
    action: (
      prev: ChurnActionResult | null,
      fd: FormData,
    ) => Promise<ChurnActionResult>;
    label: string;
  }
> = {
  founder_call: {
    action: scheduleFounderCallAction,
    label: "Plan a call",
  },
  service_comp: {
    action: offerServiceCompAction,
    label: "Offer a free service",
  },
  intervention_started: {
    action: markInterventionStartedAction,
    label: "We are on it",
  },
};

function ResolveButton({
  ownerId,
  interventionId,
}: {
  ownerId: string;
  interventionId: string;
}) {
  const [state, dispatch, pending] = useActionState(resolveInterventionAction, null);
  return (
    <form action={dispatch}>
      <input type="hidden" name="ownerId" value={ownerId} />
      <input type="hidden" name="interventionId" value={interventionId} />
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>
        {pending ? "Saving…" : "Done"}
      </Button>
      {state && !state.ok && (
        <span className="text-sm text-danger ml-2">{state.error}</span>
      )}
    </form>
  );
}

export function OwnerChurnPanel({
  ownerId,
  view,
}: {
  ownerId: string;
  view: OwnerChurnView;
}) {
  const { breakdown, savePlan, signals, feed } = view;

  const band = BAND[breakdown.band];

  return (
    <div className="case-stack">
      <WorkCard
        title="How it is going"
        aside={<ActionButton action={runChurnAnalysisAction} ownerId={ownerId} label="Check again" />}
      >
        <div className="risk">
          <p className="num" data-tone={band.tone}>
            <b>{breakdown.score}</b> of 100
          </p>
          <div>
            <StateDot tone={band.tone}>{band.words}</StateDot>
            <p className="case-text">The higher the number, the more likely the owner is to leave. {breakdown.contributions.length === 0 ? "Nothing worries us now." : ""}</p>
          </div>
        </div>
        {breakdown.contributions.length > 0 && (
          <ul className="todo">
            {breakdown.contributions.map((c) => (
              <li key={c.kind} data-tone={c.level === "flag" ? "danger" : "warn"}>
                <b>{c.label}</b>
                <p>{c.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>

      {savePlan.length > 0 && (
        <WorkCard title="What to do" note="What you start here stays in the list below until it is done.">
          <ul className="money-lines plan">
            {savePlan.map((step, i) => {
              const def = step.intervention ? INTERVENTION_ACTION[step.intervention] : null;
              return (
                <li key={`${step.intervention ?? "advisory"}-${i}`}>
                  <div>
                    <b>{step.title}</b>
                    <small>{step.rationale}</small>
                  </div>
                  {def && <ActionButton action={def.action} ownerId={ownerId} label={def.label} />}
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}

      {feed.length > 0 && (
        <WorkCard title="Already done" count={feed.length}>
          <ul className="money-lines plan">
            {feed.map((item) => (
              <li key={item.id}>
                <div>
                  <b>{item.title}</b>
                  <small>
                    {[fmtDate(item.firedAt), item.resolvedAt ? `done ${fmtDate(item.resolvedAt)}` : null, item.detail].filter(Boolean).join(" · ")}
                  </small>
                </div>
                {item.open && <ResolveButton ownerId={ownerId} interventionId={item.id} />}
              </li>
            ))}
          </ul>
        </WorkCard>
      )}

      <WorkCard title="What it is based on" count={signals.length || undefined}>
        {signals.length === 0 ? (
          <p className="case-none">No statements yet. The risk is counted from payouts, disputes, open repairs and how full the villas are.</p>
        ) : (
          <ul className="money-lines">
            {signals.map((s) => (
              <li key={s.id}>
                <div>
                  <b>{s.label}</b>
                  <small>{s.detail}</small>
                </div>
                <StateDot tone={SIGNAL_TONE[s.tone]}>{fmtDate(s.when)}</StateDot>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
