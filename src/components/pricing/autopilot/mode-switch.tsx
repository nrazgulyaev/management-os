"use client";

import { setModeAction } from "@/features/price-autopilot/actions";
import { useAct } from "./use-act";

const MODES = [
  { key: "off", label: "Off" },
  { key: "suggest", label: "Suggest" },
  { key: "auto", label: "Automatic" },
] as const;

export function ModeSwitch({ mode, canManage }: { mode: "off" | "suggest" | "auto"; canManage: boolean }) {
  const { act, busy, error } = useAct();
  return (
    <>
      <div className="ap-mode" role="radiogroup" aria-label="How the autopilot works" aria-busy={busy}>
        {MODES.map((m) => (
          <button key={m.key} type="button" role="radio" aria-checked={mode === m.key} disabled={busy || !canManage} onClick={() => mode !== m.key && act(() => setModeAction({ mode: m.key }))}>
            {m.label}
          </button>
        ))}
      </div>
      {error && <p className="ap-error" role="alert">{error}</p>}
    </>
  );
}
