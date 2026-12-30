"use client";

/** How free the assistant is, how it writes and what it may read. Every choice is saved at once. */

import * as React from "react";
import { WorkCard } from "@/components/dashboard/work-page";
import { Button } from "@/components/ui/button";
import {
  setAgentModeAction,
  setAgentToneAction,
  setAgentKnowledgeSourcesAction,
} from "@/features/ai-agents/agent-config-actions";
import type { AgentMode, ConfigurableAgentKey, KnowledgeSources } from "@/features/ai-agents/agent-config-keys";

const MODES: { value: AgentMode; label: string; blurb: string }[] = [
  { value: "semi", label: "Writes, a person sends", blurb: "You read every draft before it goes out. We advise this one." },
  { value: "auto", label: "Writes and sends", blurb: "Nobody checks first. Everything it sends stays in the audit log." },
  { value: "off", label: "Does not write", blurb: "People write every reply themselves." },
];

const SOURCES: { key: keyof KnowledgeSources; label: string; blurb: string }[] = [
  { key: "conversation", label: "The conversation itself", blurb: "What the person has written before. Without it the drafts are of little use." },
  { key: "project_memory", label: "Saved facts", blurb: "What is already known about this person and the villa." },
  { key: "templates", label: "Your message templates", blurb: "To write the way your team writes." },
];

type Said = { ok: boolean; text: string } | null;
const Note = ({ said }: { said: Said }) => (said ? <p className={said.ok ? "sheet-note" : "sheet-problem"} role={said.ok ? "status" : "alert"}>{said.text}</p> : null);

export function AgentConfigForm({
  agentKey,
  currentMode,
  currentTone,
  currentSources,
}: {
  agentKey: ConfigurableAgentKey;
  currentMode: AgentMode;
  currentTone: string | null;
  currentSources: KnowledgeSources;
}) {
  const [mode, setMode] = React.useState(currentMode);
  const [tone, setTone] = React.useState(currentTone ?? "");
  const [sources, setSources] = React.useState(currentSources);
  const [pending, startTransition] = React.useTransition();
  const [said, setSaid] = React.useState<{ mode?: Said; tone?: Said; sources?: Said }>({});

  function saveMode(next: AgentMode) {
    const prev = mode;
    setMode(next);
    startTransition(async () => {
      const r = await setAgentModeAction({ agentKey, mode: next });
      if (!r.ok) setMode(prev);
      setSaid({ mode: r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error } });
    });
  }

  function saveTone() {
    const value = tone.trim();
    startTransition(async () => {
      const r = await setAgentToneAction({ agentKey, tone: value || null });
      setSaid({ tone: r.ok ? { ok: true, text: r.hasTone ? "Saved. The next draft is written this way." : "Cleared. It writes in its usual way." } : { ok: false, text: r.error } });
    });
  }

  function toggleSource(key: keyof KnowledgeSources) {
    const prev = sources;
    const next = { ...sources, [key]: !sources[key] };
    setSources(next);
    startTransition(async () => {
      const r = await setAgentKnowledgeSourcesAction({ agentKey, knowledgeSources: next });
      if (!r.ok) setSources(prev);
      setSaid({ sources: r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.error } });
    });
  }

  return (
    <>
      <WorkCard title="How free it is">
        <fieldset className="pick-one" disabled={pending}>
          <legend className="sr-only">How free it is</legend>
          {MODES.map((m) => (
            <label key={m.value}>
              <input type="radio" name="agent-mode" checked={mode === m.value} onChange={() => saveMode(m.value)} />
              <span>
                <b>{m.label}</b>
                <small>{m.blurb}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <Note said={said.mode ?? null} />
      </WorkCard>

      <WorkCard title="How it writes and what it reads">
        <div className="set-line">
          <label>
            <span className="text-label">Tone of voice</span>
            <input type="text" value={tone} maxLength={280} onChange={(e) => setTone(e.target.value)} placeholder="Warm and short, no exclamation marks" />
          </label>
          <Button type="button" variant="secondary" disabled={pending || tone.trim() === (currentTone ?? "")} onClick={saveTone}>
            Save tone
          </Button>
        </div>
        <Note said={said.tone ?? null} />
        <div className="set-switches">
          {SOURCES.map((s) => (
            <label key={s.key} className="sheet-switch">
              <input type="checkbox" checked={sources[s.key]} disabled={pending} onChange={() => toggleSource(s.key)} />
              <span>
                <b>{s.label}</b>
                <small>{s.blurb}</small>
              </span>
            </label>
          ))}
        </div>
        <Note said={said.sources ?? null} />
      </WorkCard>
    </>
  );
}
