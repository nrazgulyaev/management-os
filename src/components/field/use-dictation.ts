"use client";

import * as React from "react";

interface Recognition {
  start: () => void;
  stop: () => void;
  abort: () => void;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((e?: { error?: string }) => void) | null;
  onend: (() => void) | null;
}
type Ctor = new () => Recognition;

/** Speech to text by the phone itself. `can` is false where the browser has none: the keyboard's microphone is left. */
export function useDictation(lang: string, onText: (spoken: string) => void) {
  const [can, setCan] = React.useState(false);
  const [listening, setListening] = React.useState(false);
  const current = React.useRef<Recognition | null>(null);
  const say = React.useRef(onText);
  React.useEffect(() => {
    say.current = onText;
  });
  const ctor = () => {
    const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition;
  };
  React.useEffect(() => {
    setCan(Boolean(ctor()));
    return () => current.current?.abort();
  }, []);

  function stop() {
    current.current?.stop();
    setListening(false);
  }
  function start() {
    const C = ctor();
    if (!C) return;
    const r = new C();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => say.current(Array.from(e.results, (x) => x[0].transcript).join(" ").replace(/\s+/g, " ").trim());
    r.onend = () => setListening(false);
    // No signal or no permission: the button would only fail again.
    r.onerror = (e) => {
      setListening(false);
      if (!["no-speech", "aborted"].includes(e?.error ?? "")) setCan(false);
    };
    current.current = r;
    r.start();
    setListening(true);
  }
  return { can, listening, start, stop };
}
