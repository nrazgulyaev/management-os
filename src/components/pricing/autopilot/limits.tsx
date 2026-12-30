"use client";

import * as React from "react";
import { saveSettingsAction } from "@/features/price-autopilot/actions";
import { WorkCard } from "@/components/dashboard/work-page";
import { useAct } from "./use-act";

interface Settings {
  maxChange: number;
  maxDaily: number;
  aiApplies: boolean;
  aiEveryHours: number;
  instructions: string;
}

const EVERY = [1, 3, 6, 12, 24];

export function Limits({ initial, noFloor, canManage }: { initial: Settings; noFloor: string[]; canManage: boolean }) {
  const [s, setS] = React.useState(initial);
  const [saved, setSaved] = React.useState(false);
  const { act, busy, error } = useAct();
  const set = (patch: Partial<Settings>) => {
    setSaved(false);
    setS((x) => ({ ...x, ...patch }));
  };
  return (
    <WorkCard id="limits" title="Limits and instructions">
      <form
        className="ap-limits"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => saveSettingsAction(s), () => setSaved(true));
        }}
      >
        <fieldset disabled={!canManage}>
          <label>
            <span>Never further from your rules than</span>
            <b>{s.maxChange}%</b>
            <input type="range" min={1} max={60} value={s.maxChange} onChange={(e) => set({ maxChange: Number(e.target.value), maxDaily: Math.min(s.maxDaily, Number(e.target.value)) })} />
          </label>
          <label>
            <span>Never more in one day than</span>
            <b>{s.maxDaily}%</b>
            <input type="range" min={1} max={s.maxChange} value={s.maxDaily} onChange={(e) => set({ maxDaily: Number(e.target.value) })} />
          </label>
          <p>
            Prices also stay between the lowest and the highest price of your rules. A price typed by hand is never touched.
            {noFloor.length > 0 && <strong> No lowest price yet: {noFloor.join(", ")}. Automatic mode leaves {noFloor.length === 1 ? "this villa" : "these villas"} alone until there is one.</strong>}
          </p>
          <label className="words">
            <span>What the assistant should know</span>
            <textarea rows={4} maxLength={6000} value={s.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="Which villas matter most, what you never want to do, how you treat holidays, which competitors to trust" />
          </label>
          <label className="often">
            <span>It reviews prices</span>
            <select className="select" value={s.aiEveryHours} onChange={(e) => set({ aiEveryHours: Number(e.target.value) })}>
              {[...new Set([...EVERY, s.aiEveryHours])].sort((a, b) => a - b).map((h) => (
                <option key={h} value={h}>
                  {h === 1 ? "Every hour" : h === 24 ? "Once a day" : `Every ${h} hours`}
                </option>
              ))}
            </select>
          </label>
          <label className="ap-check">
            <input type="checkbox" checked={s.aiApplies} onChange={(e) => set({ aiApplies: e.target.checked })} />
            Let it apply its own edits of scenarios, within these limits
          </label>
        </fieldset>
        {error && (
          <p className="ap-error" role="alert">
            {error}
          </p>
        )}
        {canManage && (
          <div className="ap-acts">
            <button type="submit" className="btn btn-accent" disabled={busy}>
              Save
            </button>
            {saved && <span role="status">Saved</span>}
          </div>
        )}
      </form>
    </WorkCard>
  );
}
