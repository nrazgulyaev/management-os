"use client";

import * as React from "react";
import { askAssistantAction, decideProposalAction, reviewNowAction } from "@/features/price-autopilot/actions";
import type { AutopilotPage } from "@/features/price-autopilot/view";
import { stayMoment } from "@/lib/stay-dates";
import { useAct } from "./use-act";

type Note = AutopilotPage["notes"][number];
type Proposal = Note["proposals"][number];

const TITLE = { create: "New scenario", change: "Change", pause: "Pause" } as const;
const DONE = { applied: "In place", declined: "Declined", undone: "Taken back", replaced: "Out of date", open: "" } as const;

export function Assistant({ notes, blocked, canEdit, hours, on }: { notes: Note[]; blocked: string | null; canEdit: boolean; hours: number; on: boolean }) {
  const [text, setText] = React.useState("");
  const { act, busy, error } = useAct();
  const [first, ...older] = notes;
  return (
    <section className="ap-mind" aria-label="Pricing assistant">
      <div className="say">
        <h2>Assistant</h2>
        {first ? (
          <>
            {first.request && <blockquote>{first.request}</blockquote>}
            <p className="sum">{first.summary}</p>
            {first.findings.length > 0 && (
              <ul>
                {first.findings.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
            <small>{stayMoment(first.at)}</small>
          </>
        ) : (
          <p className="sum">It reads your scenarios, what they sold, how full the villas are and what competitors ask, then proposes edits. You decide, or let it work within your limits.</p>
        )}
        {blocked ? (
          <p className="off">{blocked}</p>
        ) : (
          canEdit && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                act(() => askAssistantAction({ request: text }), () => setText(""));
              }}
            >
              <textarea aria-label="Ask the assistant" rows={3} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Describe a scenario in your own words, or ask why something does not sell" />
              <div>
                <button type="submit" className="btn btn-accent" disabled={busy || text.trim().length < 3}>
                  {busy ? "Thinking" : "Ask"}
                </button>
                <button type="button" className="ap-link" disabled={busy} onClick={() => act(() => reviewNowAction())}>
                  Review prices now
                </button>
              </div>
              {on && <small>It also looks by itself every {hours === 1 ? "hour" : `${hours} hours`}.</small>}
            </form>
          )
        )}
        {error && (
          <p className="off" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="props">
        {first && first.proposals.length > 0 ? (
          first.proposals.map((p) => <ProposalView key={p.id} p={p} canEdit={canEdit} busy={busy} decide={(to) => act(() => decideProposalAction({ id: p.id, to }))} />)
        ) : (
          <p className="none">{first ? "Nothing to change. The scenarios stay as they are." : "Its proposals will appear here, each with the reason and the figures behind it."}</p>
        )}
        {older.some((n) => n.proposals.length > 0) && (
          <details>
            <summary>Earlier proposals</summary>
            {older.flatMap((n) => n.proposals.map((p) => <ProposalView key={p.id} p={p} canEdit={canEdit} busy={busy} decide={(to) => act(() => decideProposalAction({ id: p.id, to }))} />))}
          </details>
        )}
      </div>
    </section>
  );
}

function ProposalView({ p, canEdit, busy, decide }: { p: Proposal; canEdit: boolean; busy: boolean; decide: (to: "apply" | "decline" | "undo") => void }) {
  return (
    <article data-status={p.status}>
      <span className="kind">{TITLE[p.action]}</span>
      <h3>{p.name}</h3>
      {p.does && <p className="does">{p.does}</p>}
      {p.action === "change" && p.did && p.did !== p.does && <p className="did">Before: {p.did}</p>}
      <p>{p.why}</p>
      <div>
        {p.status === "open" ? (
          canEdit && (
            <>
              <button type="button" className="btn btn-accent" disabled={busy} onClick={() => decide("apply")}>
                {p.action === "pause" ? "Pause it" : "Apply"}
              </button>
              <button type="button" className="ap-link" disabled={busy} onClick={() => decide("decline")}>
                No, thanks
              </button>
            </>
          )
        ) : (
          <>
            <b>{DONE[p.status]}</b>
            {p.status === "applied" && canEdit && (
              <button type="button" className="ap-link" disabled={busy} onClick={() => decide("undo")}>
                Take it back
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
