"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveInspectionTemplateAction, archiveInspectionTemplateAction } from "@/features/operations/inspection-actions";
import { WorkCard } from "@/components/dashboard/work-page";
import { askConfirm } from "@/components/ui/ask";

type Item = { area: string; label: string; severity: "minor" | "major" | "critical"; photoRequired: boolean };

export function TemplateEditor({ id, name: n0, description: d0, isDefault: def0, items: i0 }: {
  id?: string; name: string; description: string | null; isDefault: boolean; items: Item[];
}) {
  const router = useRouter();
  const [name, setName] = useState(n0);
  const [description, setDescription] = useState(d0 ?? "");
  const [isDefault, setDefault] = useState(def0);
  const [items, setItems] = useState<Item[]>(i0);
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = (i: number, p: Partial<Item>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const save = () =>
    start(async () => {
      const r = await saveInspectionTemplateAction({ id, name, description, isDefault, items });
      if (!r.ok) return setMsg({ bad: true, text: r.error });
      setMsg({ bad: false, text: "Saved." });
      router.refresh();
      if (!id) router.push(`/dashboard/operations/inspections/templates?edit=${r.id}`);
    });
  const archive = async () => {
    if (!id || !(await askConfirm(`Remove the list "${name}"? Checks made with it stay.`, "Remove", { danger: true }))) return;
    start(async () => {
      const r = await archiveInspectionTemplateAction({ id });
      if (!r.ok) setMsg({ bad: true, text: r.error });
      else router.push("/dashboard/operations/inspections/templates");
    });
  };

  return (
    <div className="sheet-form site-form">
      <WorkCard title={id ? "Change the list" : "New list"}>
        <div className="two">
          <label>
            <span className="text-label">Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Villa before a guest" />
          </label>
          <label>
            <span className="text-label">What it is for</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
        </div>
        <div className="site-villas" data-one>
          <label>
            <input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} />
            <span>
              <b>Use this list when no other is chosen</b>
            </span>
          </label>
        </div>
        <ul className="points">
          {items.map((it, i) => (
            <li key={i}>
              <input value={it.area} onChange={(e) => set(i, { area: e.target.value })} placeholder="Room" aria-label="Room" />
              <input value={it.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="What to look at" aria-label="What to look at" />
              <select value={it.severity} onChange={(e) => set(i, { severity: e.target.value as Item["severity"] })} aria-label="How serious a fault is">
                <option value="minor">Small fault</option>
                <option value="major">Serious fault</option>
                <option value="critical">Guest cannot move in</option>
              </select>
              <label>
                <input type="checkbox" checked={it.photoRequired} onChange={(e) => set(i, { photoRequired: e.target.checked })} /> Photo
              </label>
              <button type="button" aria-label={`Remove ${it.label || "this point"}`} onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <div className="set-go">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            {pending ? "Saving…" : "Save the list"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setItems((xs) => [...xs, { area: xs.at(-1)?.area ?? "", label: "", severity: "major", photoRequired: false }])}>
            Add a point
          </button>
          {id && (
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={archive}>
              Remove the list
            </button>
          )}
        </div>
        {msg && (
          <p className="said" role={msg.bad ? "alert" : "status"} data-bad={msg.bad || undefined}>
            {msg.text}
          </p>
        )}
      </WorkCard>
    </div>
  );
}
