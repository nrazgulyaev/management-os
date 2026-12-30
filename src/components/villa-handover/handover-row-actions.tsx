"use client";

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
  const cls = "rounded border border-line-soft bg-canvas px-2 py-1.5 text-sm";

  if (msg?.ok) {
    return (
      <p className="text-sm text-success" role="status">
        Accepted. <a className="underline" href={`/dashboard/villas/${msg.villaId}`}>Open the villa</a>
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className={cls} value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
        <option value="">New project…</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {!projectId && (
        <input
          className={cls}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Project name"
          aria-label="New project name"
        />
      )}
      <button
        type="button"
        className="btn btn-accent btn-sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await acceptHandoverAction({
              id,
              projectId: projectId || null,
              newProjectName: projectId ? undefined : newName,
            });
            setMsg(r.ok ? { ok: true, text: "", villaId: r.villaId } : { ok: false, text: r.error });
          })
        }
      >
        {pending ? "Accepting…" : "Accept villa"}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={pending}
        onClick={async () => {
          const answer = await askText("Decline this handover?", { label: "Reason, if you want to give one", type: "note", min: 0, confirmLabel: "Decline", danger: true });
          if (answer === null) return;
          const note = answer || undefined;
          start(async () => {
            const r = await declineHandoverAction({ id, note });
            if (!r.ok) setMsg({ ok: false, text: r.error });
          });
        }}
      >
        Decline
      </button>
      {msg && !msg.ok && <span className="text-xs text-danger">{msg.text}</span>}
    </div>
  );
}
