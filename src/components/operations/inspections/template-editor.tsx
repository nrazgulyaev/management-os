"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveInspectionTemplateAction, archiveInspectionTemplateAction } from "@/features/operations/inspection-actions";
import { inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";

type Item = { area: string; label: string; severity: "minor" | "major" | "critical"; photoRequired: boolean };

export function TemplateEditor({ id, name: n0, description: d0, isDefault: def0, items: i0 }: {
  id?: string; name: string; description: string | null; isDefault: boolean; items: Item[];
}) {
  const router = useRouter();
  const [name, setName] = useState(n0);
  const [description, setDescription] = useState(d0 ?? "");
  const [isDefault, setDefault] = useState(def0);
  const [items, setItems] = useState<Item[]>(i0);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (i: number, p: Partial<Item>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));

  return (
    <div className="card p-4 flex flex-col gap-3">
      <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Template name" />
      <textarea className={textareaCls} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optional)" />
      <label className="text-[13px] text-ink-2 flex items-center gap-2">
        <input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} /> Default template
      </label>
      <div className="flex flex-col gap-2">
        {items.map((it, i) => (
          <div key={i} className="grid grid-cols-1 md:grid-cols-[160px_1fr_110px_90px_auto] gap-2 items-center">
            <input className={inputCls} value={it.area} onChange={(e) => set(i, { area: e.target.value })} placeholder="Area" />
            <input className={inputCls} value={it.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Check" />
            <select className={selectCls} value={it.severity} onChange={(e) => set(i, { severity: e.target.value as Item["severity"] })}>
              <option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical</option>
            </select>
            <label className="text-[12px] text-ink-2 flex items-center gap-1"><input type="checkbox" checked={it.photoRequired} onChange={(e) => set(i, { photoRequired: e.target.checked })} /> Photo</label>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setItems((xs) => [...xs, { area: xs.at(-1)?.area ?? "", label: "", severity: "major", photoRequired: false }])}>Add item</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => start(async () => {
          const r = await saveInspectionTemplateAction({ id, name, description, isDefault, items });
          if (!r.ok) setMsg(r.error); else { setMsg("Saved."); router.refresh(); if (!id) router.push(`/dashboard/operations/inspections/templates?edit=${r.id}`); }
        })}>{pending ? "Saving…" : "Save template"}</button>
        {id && <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => start(async () => {
          const r = await archiveInspectionTemplateAction({ id });
          if (!r.ok) setMsg(r.error); else router.push("/dashboard/operations/inspections/templates");
        })}>Archive</button>}
        {msg && <span className="text-[12px] text-ink-3" role="status">{msg}</span>}
      </div>
    </div>
  );
}
