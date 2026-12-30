"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Mic, Square } from "lucide-react";
import { sendCleaningNoteAction } from "@/features/operations/cleaning-actions";
import { fieldWords, type FieldLang } from "@/features/field/i18n";
import { useDictation } from "./use-dictation";

export interface SentNote {
  id: string;
  body: string;
  at: string;
}

/** Say it or write it: the manager gets it, and tasks are made out of what has to be done. */
export function NoteBox({ lang, taskId, sent }: { lang: FieldLang; taskId: string; sent: SentNote[] }) {
  const t = fieldWords(lang);
  const router = useRouter();
  const [text, setText] = React.useState("");
  const [voice, setVoice] = React.useState(false);
  const [state, setState] = React.useState<"idle" | "sending" | "failed">("idle");
  // What was typed before the microphone stays in front of the new words.
  const before = React.useRef("");
  const mic = useDictation(lang === "id" ? "id-ID" : "en-US", (spoken) => {
    setVoice(true);
    setText([before.current, spoken].filter(Boolean).join(" ").slice(0, 1500));
  });

  async function send() {
    if (mic.listening) mic.stop();
    setState("sending");
    const ok = await sendCleaningNoteAction({ taskId, text, byVoice: voice }).then((r) => r.ok, () => false);
    setState(ok ? "idle" : "failed");
    if (!ok) return;
    setText("");
    setVoice(false);
    router.refresh();
  }

  return (
    <section className="fl-notes">
      <h2>{t.tellManager}</h2>
      {mic.can && (
        <button
          type="button"
          className="mic"
          aria-pressed={mic.listening}
          onClick={() => {
            if (mic.listening) return mic.stop();
            before.current = text.trim();
            mic.start();
          }}
        >
          {mic.listening ? <Square aria-hidden /> : <Mic aria-hidden />}
          {mic.listening ? t.stopTalking : t.talk}
        </button>
      )}
      <textarea rows={3} maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} placeholder={mic.can ? t.orWrite : t.writeHere} aria-label={t.tellManager} />
      {text.trim() && (
        <button type="button" className="fl-big" disabled={state === "sending"} onClick={send}>
          {state === "sending" ? t.sending : t.send}
        </button>
      )}
      {state === "failed" && (
        <p className="fl-error" role="alert">
          {t.failed}
        </p>
      )}
      {sent.map((n) => (
        <p key={n.id} className="was">
          {n.body}
          <small>{`${t.sentAt} ${n.at}`}</small>
        </p>
      ))}
    </section>
  );
}
