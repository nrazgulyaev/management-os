"use client";

import * as React from "react";
import { setScenarioAction } from "@/features/price-autopilot/actions";
import { conditionsText, effectFigure, effectText } from "@/features/price-autopilot/scenario";
import type { AutopilotPage } from "@/features/price-autopilot/view";
import { WorkCard } from "@/components/dashboard/work-page";
import { BLANK, ScenarioEditor } from "./scenario-editor";
import { useAct } from "./use-act";

type Scenario = AutopilotPage["scenarios"][number];
const nights = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;

export function Scenarios({ list, villas, mode, canEdit }: { list: Scenario[]; villas: { id: string; name: string }[]; mode: "off" | "suggest" | "auto"; canEdit: boolean }) {
  const [editing, setEditing] = React.useState<string | "new" | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const { act, busy, error } = useAct();
  const close = () => setEditing(null);
  const sold = list.some((s) => s.sold > 0);
  return (
    <WorkCard
      id="scenarios"
      title="Scenarios"
      count={list.length}
      aside={
        canEdit && editing !== "new" ? (
          <button type="button" className="btn btn-accent" onClick={() => setEditing("new")}>
            New scenario
          </button>
        ) : undefined
      }
    >
      {editing === "new" && <ScenarioEditor id={null} initial={BLANK} villas={villas} onClose={close} />}
      {error && (
        <p className="ap-error" role="alert">
          {error}
        </p>
      )}
      {list.length === 0 && editing !== "new" && (
        <p className="case-text">A scenario says when a night needs a different price and what to do with it: lower the last free nights, raise a week that fills up, sell a short gap between two stays. Write one here, or describe it to the assistant in your own words.</p>
      )}
      <ul className="ap-list">
        {list.map((s) =>
          editing === s.id ? (
            <li key={s.id} data-edit>
              <ScenarioEditor id={s.id} initial={s.draft} villas={villas} onClose={close} />
            </li>
          ) : (
            <li key={s.id} data-off={!s.isOn || undefined}>
              <span className="amount" data-long={effectFigure(s.draft.effect).length > 5 || undefined}>
                {effectFigure(s.draft.effect)}
              </span>
              <div className="what">
                <h3>{s.draft.name}</h3>
                <p>
                  {conditionsText(s.draft.conditions)}: {effectText(s.draft.effect)}
                </p>
                <small>
                  {s.villas === null ? "Every villa" : s.villas.join(", ")}
                  {s.byAi && ", written by the assistant"}
                </small>
              </div>
              <div className="got">
                {s.isOn ? <b>{mode === "off" ? "Waiting" : `${nights(s.now)} now`}</b> : <b>Paused</b>}
                <small>
                  {s.sold === 0
                    ? "Nothing sold with it yet"
                    : `${nights(s.sold)} sold${s.paid.length > 0 ? ` for ${s.paid.join(", ")}` : ""}${s.versus.length > 0 ? `, ${s.versus.join(", ")} against the rules` : ""}`}
                </small>
              </div>
              {canEdit && (
                <div className="acts">
                  <button type="button" role="switch" aria-checked={s.isOn} aria-label={`${s.draft.name} is on`} className="ap-switch" disabled={busy} onClick={() => act(() => setScenarioAction({ id: s.id, to: s.isOn ? "off" : "on" }))} />
                  <button type="button" className="ap-link" onClick={() => setEditing(s.id)}>
                    Edit
                  </button>
                  <button type="button" className="ap-link" disabled={busy} onBlur={() => setRemoving(null)} onClick={() => (removing === s.id ? act(() => setScenarioAction({ id: s.id, to: "removed" })) : setRemoving(s.id))}>
                    {removing === s.id ? "Yes, remove" : "Remove"}
                  </button>
                </div>
              )}
            </li>
          ),
        )}
      </ul>
      {sold && <p className="case-none">A night counts for a scenario when it was booked at the changed price. The guest might have come without the change too.</p>}
    </WorkCard>
  );
}
