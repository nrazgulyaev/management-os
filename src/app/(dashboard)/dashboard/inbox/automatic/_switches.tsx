"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { setAutoRepliesAction, setReadStayTimesAction, setTeamLanguageAction, setVillaTopicAction } from "@/features/inbox/guest-actions";
import { LANGUAGES } from "@/features/inbox/guest-pure";

type Done = { ok: true } | { ok: false; error: string };

function useSave() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function save(work: () => Promise<Done>) {
    setBusy(true);
    setError(null);
    const r = await work().catch(() => ({ ok: false as const, error: "That did not work. Check your connection and try again." }));
    if (r.ok) router.refresh();
    else setError(r.error);
    setBusy(false);
  }
  const alert = error && <span role="alert" className="text-xs text-danger">{error}</span>;
  return { busy, save, alert };
}

export function MasterSwitch({ on }: { on: boolean }) {
  const { busy, save, alert } = useSave();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <strong>Automatic answers are {on ? "on" : "off"}</strong>
      <button type="button" className={`btn btn-sm min-h-11 ${on ? "btn-secondary" : "btn-accent"}`} disabled={busy} onClick={() => void save(() => setAutoRepliesAction({ on: !on }))}>
        {on ? "Turn off" : "Turn on"}
      </button>
      {alert}
    </div>
  );
}

export function StayTimesSwitch({ on }: { on: boolean }) {
  const { busy, save, alert } = useSave();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <strong>Reading times from every guest message is {on ? "on" : "off"}</strong>
      <button type="button" className={`btn btn-sm min-h-11 ${on ? "btn-secondary" : "btn-accent"}`} disabled={busy} onClick={() => void save(() => setReadStayTimesAction({ on: !on }))}>
        {on ? "Turn off" : "Turn on"}
      </button>
      {alert}
    </div>
  );
}

export function TopicSwitch({ villaId, villaName, topic, label, on }: { villaId: string; villaName: string; topic: string; label: string; on: boolean }) {
  const { busy, save, alert } = useSave();
  return (
    <div>
      <label className="flex items-center gap-2 min-h-11 text-sm">
        <input type="checkbox" checked={on} disabled={busy} aria-label={`${label}, ${villaName}`} onChange={(e) => void save(() => setVillaTopicAction({ villaId, topic, on: e.target.checked }))} />
        <span>{label}: {on ? "allowed" : "off"}</span>
      </label>
      {alert}
    </div>
  );
}

export function TeamLanguage({ value }: { value: string }) {
  const { busy, save, alert } = useSave();
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <label className="text-sm" htmlFor="team-language">Your team reads guest messages in</label>
      <select id="team-language" className="select w-auto min-h-11" value={value} disabled={busy} onChange={(e) => void save(() => setTeamLanguageAction({ language: e.target.value }))}>
        {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      {alert}
    </div>
  );
}
