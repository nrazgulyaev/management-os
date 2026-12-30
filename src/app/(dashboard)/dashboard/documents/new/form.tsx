"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PlaceFields } from "@/components/documents/place-fields";
import { KIND, SEEN_BY } from "@/components/documents/words";
import { Problem, Row } from "@/components/finance/finance-form";
import { createDocumentAction } from "@/features/documents/actions";
import type { Place } from "@/features/documents/places";
import { feedDocumentToAgentAction } from "../ai-knowledge-actions";

export function DocumentForm({ places, agents = [], onSuccess, onCancel }: { places: Record<string, Place[]>; agents?: { id: string; name: string }[]; onSuccess?: () => void; onCancel?: () => void }) {
  const router = useRouter();
  const [v, setV] = React.useState({ title: "", documentType: "contract", entityType: "villa", entityId: "", visibility: "internal", agentId: "" });
  const [error, setError] = React.useState<string | null>(null);
  const [made, setMade] = React.useState(false);
  const [busy, start] = React.useTransition();
  const set = (part: Partial<typeof v>) => setV((old) => ({ ...old, ...part }));
  const finish = () => (onSuccess ? onSuccess() : router.push("/dashboard/documents"));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (made) return finish();
        const fd = new FormData(e.currentTarget);
        for (const k of ["title", "documentType", "entityType", "entityId", "visibility"] as const) fd.set(k, v[k]);
        fd.set("status", "active");
        start(async () => {
          setError(null);
          const res = await createDocumentAction(null, fd).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
          if (!res.ok) return setError(res.error);
          if (v.agentId) {
            // The document is saved already: say so, whatever the assistant answers.
            const fed = await feedDocumentToAgentAction({ documentId: res.id, agentId: v.agentId }).catch(() => ({ ok: false as const, error: "" }));
            if (!fed.ok) {
              setMade(true);
              return setError(`The document is saved, but the assistant could not read it. ${fed.error}`.trim());
            }
          }
          finish();
        });
      }}
    >
      <div className="fin-form">
        <Row label="Name" wide>
          <input required minLength={2} maxLength={200} value={v.title} placeholder="Agreement with the owner of Villa Laut" onChange={(e) => set({ title: e.target.value })} />
        </Row>
        <Row label="Kind">
          <select value={v.documentType} onChange={(e) => set({ documentType: e.target.value })}>
            {Object.entries(KIND).map(([k, text]) => (
              <option key={k} value={k}>
                {text}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Who sees it">
          <select value={v.visibility} onChange={(e) => set({ visibility: e.target.value })}>
            {Object.entries(SEEN_BY).map(([k, text]) => (
              <option key={k} value={k}>
                {text}
              </option>
            ))}
          </select>
        </Row>
        <PlaceFields places={places} type={v.entityType} id={v.entityId} onChange={set} />
        {agents.length > 0 && (
          <Row label="Let an assistant read it" hint="The assistant can then answer questions from it. You can do it later too." wide>
            <select value={v.agentId} onChange={(e) => set({ agentId: e.target.value })}>
              <option value="">Nobody</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Row>
        )}
        <details className="doc-more wide">
          <summary>The file is already in our storage</summary>
          <div className="fin-form">
            <Row label="Folder in the storage">
              <input name="storageBucket" />
            </Row>
            <Row label="Path to the file">
              <input name="storagePath" />
            </Row>
            <Row label="Name of the file" wide>
              <input name="fileName" />
            </Row>
          </div>
        </details>
      </div>
      <Problem>{error}</Problem>
      <div className="sheet-foot">
        <button type="button" className="btn btn-ghost" onClick={() => (onCancel ? onCancel() : router.push("/dashboard/documents"))}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : made ? "Close" : "Save the document"}
        </button>
      </div>
    </form>
  );
}
