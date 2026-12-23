"use client";

import * as React from "react";
import { updateOwnerWeeklyPrefsAction } from "@/features/owner-portal/weekly-prefs";
import { LANGUAGES, LANGUAGE_NAMES, type Language } from "@/features/owner-weekly/weekly-pure";

export function OwnerWeeklyPrefs({ on, language, disabled }: { on: boolean; language: Language; disabled: boolean }) {
  const [value, setValue] = React.useState({ on, language });
  const [note, setNote] = React.useState<{ bad: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();

  const save = (next: { on: boolean; language: Language }) => {
    const before = value;
    setValue(next);
    setNote(null);
    start(async () => {
      const res = await updateOwnerWeeklyPrefsAction(next).catch(() => ({ ok: false, error: "That did not work. Try again." }));
      if (!res.ok) setValue(before);
      setNote(res.ok ? { bad: false, text: "Saved." } : { bad: true, text: res.error ?? "That did not work. Try again." });
    });
  };

  return (
    <div className="flex flex-col gap-2 py-3">
      <label className="flex items-center gap-2 text-sm min-h-11">
        <input type="checkbox" className="h-5 w-5" checked={value.on} disabled={disabled || busy} onChange={(e) => save({ ...value, on: e.target.checked })} />
        Send me a summary every Monday
      </label>
      <label className="flex flex-col gap-1 text-xs text-ink-3 max-w-[260px]">
        Language
        <select className="input min-h-11" value={value.language} disabled={disabled || busy} onChange={(e) => save({ ...value, language: e.target.value as Language })}>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l]}
            </option>
          ))}
        </select>
      </label>
      {note && (
        <p className={`text-[13px] ${note.bad ? "text-danger" : "text-ink-3"}`} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </div>
  );
}
