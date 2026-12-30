"use client";

import { Problem, Row } from "@/components/finance/finance-form";
import { askConfirm, askText } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import {
  acceptHandoverAction,
  cancelHandoverAction,
  declineHandoverAction,
} from "@/features/villa-handover/actions";

export function CancelHandoverButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={pending}
        onClick={async () => {
          if (!(await askConfirm("Cancel this handover?", "Cancel handover", { danger: true }))) return;
          start(async () => {
            const r = await cancelHandoverAction(id);
            if (!r.ok) setErr(r.error);
          });
        }}
      >
        Cancel
      </button>
      {err && <span className="text-xs text-danger">{err}</span>}
    </span>
  );
}

export function AcceptHandoverForm({
  id,
  defaultProjectName,
  projects,
}: {
  id: string;
  defaultProjectName: string;
  projects: Array<{ id: string; name: string }>;
}) {
  const [projectId, setProjectId] = useState("");
  const [newName, setNewName] = useState(defaultProjectName);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string; villaId?: string } | null>(null);
  if (msg?.ok) {
    return (
      <p className="case-text" role="status">
        The villa is yours now. <a href={`/dashboard/villas/${msg.villaId}`}>Open the villa</a>
      </p>
    );
  }

  return (
    <>
      <div className="fin-form">
        <Row label="Put it into">
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">A new project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Row>
        {!projectId && (
          <Row label="Name of the new project">
            <input value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Row>
        )}
      </div>
      <Problem>{msg && !msg.ok ? msg.text : null}</Problem>
      <div className="chat-press handed-acts">
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await acceptHandoverAction({ id, projectId: projectId || null, newProjectName: projectId ? undefined : newName });
              setMsg(r.ok ? { ok: true, text: "", villaId: r.villaId } : { ok: false, text: r.error });
            })
          }
        >
          {pending ? "Saving…" : "Take the villa"}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={pending}
          onClick={async () => {
            const answer = await askText("Refuse this villa? The developer sees your answer.", { label: "Reason, if you want to give one", type: "note", min: 0, confirmLabel: "Refuse", danger: true });
            if (answer === null) return;
            start(async () => {
              const r = await declineHandoverAction({ id, note: answer || undefined });
              if (!r.ok) setMsg({ ok: false, text: r.error });
            });
          }}
        >
          Refuse
        </button>
      </div>
    </>
  );
}
