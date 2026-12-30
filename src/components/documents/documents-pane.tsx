"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { feedDocumentToAgentAction, removeDocumentFromAgentAction } from "@/app/(dashboard)/dashboard/documents/ai-knowledge-actions";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import { archiveDocumentAction, unarchiveDocumentAction } from "@/features/documents/actions";
import { addDocumentVersionAction, createSignatureRequestAction, deleteDocumentAppAction, markCountersignedAction, markDocumentSignedAction, sendSignatureReminderAction } from "@/features/documents/app-actions";
import type { DocDetail } from "@/features/documents/app-services";
import { fullDay, type DocWithPlace, type Reader, type Reading } from "./documents-app";
import { PLACE, SEEN_BY, SIGNER, SIGN_STATE, docState, kind } from "./words";

const READING: Record<string, { label: string; tone: Tone }> = { ready: { label: "Has read it", tone: "ok" }, failed: { label: "Could not read it", tone: "danger" } };
const size = (n: number | null) => (n === null ? null : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const idForm = (id: string) => {
  const fd = new FormData();
  fd.set("id", id);
  return fd;
};

export function DocumentPane({ doc, readers, readings, canRead, onGone }: { doc: DocWithPlace; readers: Reader[]; readings: Reading[]; canRead: boolean; onGone: () => void }) {
  const router = useRouter();
  const [detail, setDetail] = React.useState<DocDetail | null>(null);
  // `doc` is a new object after each save, so the signatures and versions are read again.
  React.useEffect(() => {
    let current = true;
    fetch(`/api/documents/${doc.id}/detail`)
      .then((r) => (r.ok ? (r.json() as Promise<DocDetail>) : null))
      .catch(() => null)
      .then((d) => current && setDetail(d ?? { versions: [], signatures: [] }));
    return () => {
      current = false;
    };
  }, [doc]);

  // While an assistant is reading, look again every few seconds, but not for ever.
  const busyReading = readings.some((r) => !(r.state in READING));
  React.useEffect(() => {
    if (!busyReading) return;
    let left = 30;
    const t = setInterval(() => (left-- > 0 ? router.refresh() : clearInterval(t)), 4000);
    return () => clearInterval(t);
  }, [busyReading, router]);

  const state = docState(doc);
  const free = readers.filter((r) => !readings.some((x) => x.agentId === r.id));

  return (
    <section className="work-card">
      <div className="head">
        <h2>{doc.title}</h2>
        <div className="aside">
          <StateDot tone={state.tone}>{state.label}</StateDot>
        </div>
      </div>
      <dl className="case-facts">
        <div>
          <dt>Kind</dt>
          <dd>{kind(doc.documentType)}</dd>
        </div>
        <div>
          <dt>{PLACE[doc.entityType] ?? "About"}</dt>
          <dd>{doc.place ?? "No longer here"}</dd>
        </div>
        <div>
          <dt>Who sees it</dt>
          <dd>{SEEN_BY[doc.visibility]}</dd>
        </div>
        <div>
          <dt>Added</dt>
          <dd>{fullDay(doc.createdAt)}</dd>
        </div>
        {doc.expiresAt && (
          <div>
            <dt>{doc.expired ? "Ran out" : "Works until"}</dt>
            <dd>{fullDay(doc.expiresAt)}</dd>
          </div>
        )}
        <div>
          <dt>File</dt>
          <dd>{doc.hasFile ? [doc.fileName, size(doc.sizeBytes)].filter(Boolean).join(", ") || "Attached" : "Only this note, no file"}</dd>
        </div>
      </dl>
      <div className="doc-acts">
        {doc.hasFile && (
          <a className="btn btn-primary" href={`/api/documents/${doc.id}/download`} target="_blank" rel="noreferrer">
            Open the file
          </a>
        )}
        <ActButton label={doc.signedAt ? "It is not signed" : "Mark as signed"} className={doc.hasFile ? "btn btn-ghost" : "btn"} act={() => markDocumentSignedAction({ documentId: doc.id, signed: !doc.signedAt })} />
        {doc.status === "archived" ? (
          <ActButton label="Bring back" className="btn btn-ghost" act={() => unarchiveDocumentAction(null, idForm(doc.id))} />
        ) : (
          <ActButton label="Put away" className="btn btn-ghost" act={() => archiveDocumentAction(null, idForm(doc.id))} />
        )}
        <ActButton
          label="Delete"
          className="btn btn-ghost"
          sure={`Delete “${doc.title}” for good? Its versions and signatures go too.`}
          act={async () => {
            const res = await deleteDocumentAppAction({ documentId: doc.id });
            if (res.ok) onGone();
            return res;
          }}
        />
      </div>

      <div className="doc-part">
        <h3>Signatures</h3>
        <FormButton
          label="Ask to sign"
          className="btn btn-sm btn-ghost"
          title="Ask to sign"
          description="We keep the request here. Send the document yourself, and mark it when the signature comes."
          submit="Save the request"
          size="sm"
          initial={{ signerName: "", signerEmail: "", signerRole: "owner" as "owner" | "guest" | "supplier" | "counterparty" | "internal", message: "" }}
          save={(v) => createSignatureRequestAction({ documentId: doc.id, ...v })}
        >
          {(v, set) => (
            <>
              <Row label="Who signs" wide>
                <input required minLength={2} value={v.signerName} onChange={(e) => set({ signerName: e.target.value })} />
              </Row>
              <Row label="They are">
                <select value={v.signerRole} onChange={(e) => set({ signerRole: e.target.value as typeof v.signerRole })}>
                  {Object.entries(SIGNER).map(([k, text]) => (
                    <option key={k} value={k}>
                      {text}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Email, if you know it">
                <input type="email" value={v.signerEmail} onChange={(e) => set({ signerEmail: e.target.value })} />
              </Row>
              <Row label="A note for them" wide>
                <textarea rows={3} value={v.message} onChange={(e) => set({ message: e.target.value })} />
              </Row>
            </>
          )}
        </FormButton>
        {detail === null ? (
          <p className="case-none">Opening…</p>
        ) : detail.signatures.length === 0 ? (
          <p className="case-none">Nobody was asked to sign.</p>
        ) : (
          <ul>
            {detail.signatures.map((s) => {
              const st = SIGN_STATE[s.status] ?? SIGN_STATE.pending!;
              const done = ["signed", "countersigned", "declined", "cancelled"].includes(s.status);
              return (
                <li key={s.id}>
                  <div>
                    <b>{s.signerName}</b>
                    <small>{[SIGNER[s.signerRole], s.signerEmail, s.reminderCount > 0 && `reminded ${s.reminderCount} ${s.reminderCount === 1 ? "time" : "times"}`].filter(Boolean).join(", ")}</small>
                  </div>
                  <StateDot tone={st.tone}>{st.label}</StateDot>
                  {!done && (
                    <div className="acts">
                      <ActButton label="Both signed" act={() => markCountersignedAction({ requestId: s.id })} />
                      <ActButton label="I reminded them" act={() => sendSignatureReminderAction({ requestId: s.id })} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="doc-part">
        <h3>Versions</h3>
        <FormButton label="New version" className="btn btn-sm btn-ghost" title="New version" description="Write down what changed, so everyone knows which text is the last one." submit="Save the version" size="sm" initial={{ title: "", changeNote: "" }} save={(v) => addDocumentVersionAction({ documentId: doc.id, ...v })}>
          {(v, set) => (
            <>
              <Row label="Name of the version" wide>
                <input required minLength={2} value={v.title} placeholder="New dates of payment" onChange={(e) => set({ title: e.target.value })} />
              </Row>
              <Row label="What changed" wide>
                <textarea rows={3} value={v.changeNote} onChange={(e) => set({ changeNote: e.target.value })} />
              </Row>
            </>
          )}
        </FormButton>
        {detail && detail.versions.length > 0 ? (
          <ul>
            {detail.versions.map((v) => (
              <li key={v.id}>
                <div>
                  <b>{v.title}</b>
                  <small>{[`Version ${v.versionNo}`, fullDay(v.createdAt), v.fileName, size(v.sizeBytes)].filter(Boolean).join(", ")}</small>
                  {v.changeNote && <p>{v.changeNote}</p>}
                </div>
                {v.isCurrent && <StateDot tone="ok">The last one</StateDot>}
              </li>
            ))}
          </ul>
        ) : (
          detail && <p className="case-none">There is only one version.</p>
        )}
      </div>

      {(readers.length > 0 || readings.length > 0) && (
        <div className="doc-part">
          <h3>Assistants</h3>
          {free.length > 0 && canRead && doc.status === "active" && (
            <FormButton
              label="Let an assistant read it"
              className="btn btn-sm btn-ghost"
              title="Let an assistant read it"
              description={doc.hasFile ? "The assistant can then answer questions from this document." : "There is no file, so the assistant learns only the name, the kind and the dates."}
              submit="Let it read"
              size="sm"
              initial={{ agentId: free[0]!.id }}
              save={(v) => feedDocumentToAgentAction({ documentId: doc.id, agentId: v.agentId })}
            >
              {(v, set) => (
                <Row label="Assistant" wide>
                  <select value={v.agentId} onChange={(e) => set({ agentId: e.target.value })}>
                    {free.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </Row>
              )}
            </FormButton>
          )}
          {readings.length === 0 ? (
            <p className="case-none">{canRead ? "No assistant has read it." : "No assistant has read it. Reading starts to work after an AI key is set up."}</p>
          ) : (
            <ul>
              {readings.map((r) => {
                const st = READING[r.state] ?? { label: "Reading", tone: "warn" as const };
                return (
                  <li key={r.agentId}>
                    <div>
                      <b>{r.agentName}</b>
                      <small>{r.error ?? (r.whole ? "Knows the whole text" : "Knows only the name, the kind and the dates")}</small>
                    </div>
                    <StateDot tone={st.tone}>{st.label}</StateDot>
                    <div className="acts">
                      <ActButton label="Make it forget" sure={`${r.agentName} will no longer use this document. Go on?`} act={() => removeDocumentFromAgentAction({ documentId: doc.id, agentId: r.agentId })} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
