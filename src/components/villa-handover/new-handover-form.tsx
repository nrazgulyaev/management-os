"use client";

import { useState, useTransition } from "react";
import {
  createHandoverAction,
  getHandoverDefaultsAction,
} from "@/features/villa-handover/actions";
import type { HandoverOwner } from "@/features/villa-handover/handover-pure";

const inputCls = "mt-1 w-full rounded border border-line-soft bg-canvas px-3 py-2 text-sm";

export function NewHandoverForm({ villas }: { villas: Array<{ id: string; label: string }> }) {
  const [villaId, setVillaId] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [owners, setOwners] = useState<HandoverOwner[]>([]);
  const [snags, setSnags] = useState<{ open: number; critical: number; message: string | null } | null>(null);
  const [ackSnags, setAckSnags] = useState(false);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const total = owners.reduce((s, o) => s + (Number(o.sharePercent) || 0), 0);

  function pickVilla(id: string) {
    setVillaId(id);
    setMsg(null);
    setSnags(null);
    setAckSnags(false);
    if (!id) return setOwners([]);
    startTransition(async () => {
      const res = await getHandoverDefaultsAction(id);
      if (res.ok) {
        setOwners(res.owners);
        setSnags(res.openSnags);
      }
      else setMsg({ ok: false, text: res.error });
    });
  }

  function update(i: number, patch: Partial<HandoverOwner>) {
    setOwners((list) => list.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  }

  function submit() {
    setMsg(null);
    startTransition(async () => {
      const res = await createHandoverAction({
        villaId,
        targetOrganizationCode: code,
        owners: owners.map((o) => ({ ...o, email: o.email || null })),
        note: note || undefined,
        acknowledgeOpenSnags: ackSnags,
      });
      if (!res.ok) return setMsg({ ok: false, text: res.error });
      setMsg({ ok: true, text: "Handover sent. The management company will see it and accept it." });
      setVillaId("");
      setOwners([]);
      setCode("");
      setNote("");
      setSnags(null);
      setAckSnags(false);
    });
  }

  if (villas.length === 0) {
    return <p className="text-sm text-ink-3">No villas available to hand over.</p>;
  }

  return (
    <div className="flex flex-col gap-3 max-w-3xl">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="text-ink-secondary">Villa</span>
          <select className={inputCls} value={villaId} onChange={(e) => pickVilla(e.target.value)}>
            <option value="">Choose a villa…</option>
            {villas.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-ink-secondary">Management company code</span>
          <input
            className={inputCls}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="e.g. ARCONIQUE_MANAGEMENT"
          />
        </label>
      </div>

      {villaId && snags && snags.open > 0 && (
        <div className="rounded border border-danger/40 bg-danger/5 p-3 text-sm" role="alert">
          <div className="font-medium text-danger">{snags.message}</div>
          <p className="text-[12px] text-ink-3 mt-1">
            Unresolved punch-list items go to the management company with the villa.{" "}
            <a className="underline" href={`/development-os/punch-list?unit=${villaId}`} target="_blank" rel="noreferrer">
              Review the snags
            </a>
          </p>
          <label className="flex items-center gap-2 mt-2 text-[12px]">
            <input type="checkbox" checked={ackSnags} onChange={(e) => setAckSnags(e.target.checked)} />
            Hand over anyway with {snags.open} open snag{snags.open === 1 ? "" : "s"}
          </label>
        </div>
      )}
      {villaId && (
        <div className="flex flex-col gap-2">
          <div className="text-sm text-ink-secondary">Owners and shares after handover</div>
          {owners.map((o, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_120px_90px_auto] gap-2 items-center">
              <input
                className={inputCls}
                value={o.displayName}
                onChange={(e) => update(i, { displayName: e.target.value })}
                placeholder="Owner name"
              />
              <input
                className={inputCls}
                value={o.email ?? ""}
                onChange={(e) => update(i, { email: e.target.value || null })}
                placeholder="Email (optional)"
              />
              <select
                className={inputCls}
                value={o.type}
                onChange={(e) => update(i, { type: e.target.value as HandoverOwner["type"] })}
              >
                <option value="company">Company</option>
                <option value="individual">Person</option>
              </select>
              <input
                className={inputCls}
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={o.sharePercent}
                onChange={(e) => update(i, { sharePercent: Number(e.target.value) })}
                aria-label="Share %"
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm mt-1"
                onClick={() => setOwners((l) => l.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="flex items-center gap-3 text-[12px]">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                setOwners((l) => [...l, { displayName: "", type: "individual", email: null, sharePercent: 0 }])
              }
            >
              + Add owner
            </button>
            <span className={Math.abs(total - 100) > 0.01 ? "text-danger" : "text-ink-3"}>
              Total: {Math.round(total * 100) / 100}% (must be 100%)
            </span>
          </div>
          <label className="block text-sm">
            <span className="text-ink-secondary">Note for the management company (optional)</span>
            <input className={inputCls} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          className="btn btn-accent btn-sm"
          disabled={pending || !villaId || !code || owners.length === 0 || Boolean(snags && snags.open > 0 && !ackSnags)}
          onClick={submit}
        >
          {pending ? "Working…" : "Send handover"}
        </button>
        {msg && (
          <p className={`text-xs ${msg.ok ? "text-success" : "text-danger"}`} role={msg.ok ? "status" : "alert"}>
            {msg.text}
          </p>
        )}
      </div>
    </div>
  );
}
