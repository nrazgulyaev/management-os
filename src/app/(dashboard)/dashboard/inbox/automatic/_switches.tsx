"use client";

import { ActButton, Problem, useSave } from "@/components/finance/finance-form";
import { setAutoRepliesAction, setReadStayTimesAction, setTeamLanguageAction, setVillaTopicAction } from "@/features/inbox/guest-actions";
import { LANGUAGES } from "@/features/inbox/guest-pure";

export function MasterSwitch({ on }: { on: boolean }) {
  return <ActButton label={on ? "Turn off" : "Turn on"} className={on ? "btn btn-ghost" : "btn btn-primary"} act={() => setAutoRepliesAction({ on: !on })} />;
}

export function StayTimesSwitch({ on }: { on: boolean }) {
  return <ActButton label={on ? "Turn off" : "Turn on"} className={on ? "btn btn-ghost" : "btn btn-primary"} act={() => setReadStayTimesAction({ on: !on })} />;
}

export function TopicSwitch({ villaId, villaName, topic, label, on, fact, missing }: { villaId: string; villaName: string; topic: string; label: string; on: boolean; fact: string | null; missing: string }) {
  const { busy, error, run } = useSave();
  return (
    <div className="topic" data-missing={!fact || undefined}>
      <label>
        <input type="checkbox" checked={on} disabled={busy} aria-label={`${label}, ${villaName}`} onChange={(e) => run(() => setVillaTopicAction({ villaId, topic, on: e.target.checked }))} />
        <b>{label}</b>
      </label>
      <small>{fact ? (/^https?:/.test(fact) ? "A link to the map" : fact) : missing}</small>
      <Problem>{error}</Problem>
    </div>
  );
}

export function TeamLanguage({ value }: { value: string }) {
  const { busy, error, run } = useSave();
  return (
    <>
      <select aria-label="Language of the team" className="later-pick" value={value} disabled={busy} onChange={(e) => run(() => setTeamLanguageAction({ language: e.target.value }))}>
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <Problem>{error}</Problem>
    </>
  );
}
