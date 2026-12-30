"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { fieldWords, SITE_PROBLEMS, type FieldLang } from "@/features/field/i18n";
import { reportFromSiteAction } from "@/features/field/report-actions";

/** What is wrong and where, in three taps. */
export function ReportForm({ lang, villas, villaId, taskId }: { lang: FieldLang; villas: { id: string; code: string }[]; villaId?: string; taskId?: string }) {
  const t = fieldWords(lang);
  const [where, setWhere] = React.useState<string | null>(villaId ?? null);
  const [reason, setReason] = React.useState<string | null>(null);
  const [text, setText] = React.useState("");
  const [urgent, setUrgent] = React.useState(false);
  const [state, setState] = React.useState<"idle" | "busy" | "failed" | "sent">("idle");

  if (state === "sent") {
    return (
      <div className="fl-thanks">
        <Check aria-hidden />
        <h2>{t.thanks}</h2>
        <p>{t.problemSent}</p>
        <a href="/field">{t.backToday}</a>
      </div>
    );
  }

  async function send() {
    setState("busy");
    try {
      const r = await reportFromSiteAction({ villaId: where || undefined, taskId, reason: reason ?? "", text, urgent });
      setState(r.ok ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="fl-form">
      <h1>{t.whatProblem}</h1>
      <div className="why">
        {Object.entries(SITE_PROBLEMS).map(([en, id]) => (
          <button key={en} type="button" aria-pressed={reason === en} onClick={() => setReason(en)}>
            {lang === "id" ? id : en}
          </button>
        ))}
      </div>
      <h2>{t.where}</h2>
      <div className="places">
        {[{ id: "", code: t.commonArea }, ...villas].map((v) => (
          <button key={v.id} type="button" aria-pressed={where === v.id} onClick={() => setWhere(v.id)}>
            {v.code}
          </button>
        ))}
      </div>
      <textarea rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.writeMore} aria-label={t.writeMore} />
      <label className="hurry">
        <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
        {t.needNow}
      </label>
      {state === "failed" && (
        <p className="fl-error" role="alert">
          {t.failed}
        </p>
      )}
      <button type="button" className="fl-big" disabled={state === "busy" || where === null || (!reason && text.trim().length < 2)} onClick={send}>
        {state === "busy" ? t.sending : t.send}
      </button>
    </div>
  );
}
