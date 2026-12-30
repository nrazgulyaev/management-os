"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, inputCls, textareaCls } from "@/components/admin/form-shell";
import { EntityModal } from "@/components/forms/entity-modal";
import { createChecklistTemplateAction, editChecklistTemplateAction } from "@/features/operations/actions";

const ITEM_TYPES = [
  ["checkbox", "Tick it off"],
  ["photo_required", "Take a photo"],
  ["number", "Write a number"],
  ["text", "Write a note"],
  ["pass_fail", "Right or wrong"],
] as const;
type ItemType = (typeof ITEM_TYPES)[number][0];

const CATEGORY_SUGGESTIONS = ["AC", "Pool", "Electrical", "Landscaping", "Housekeeping"];

interface Item {
  section: string;
  label: string;
  itemType: ItemType;
  isRequired: boolean;
}

export interface ChecklistTemplate {
  id: string;
  name: string;
  category: string;
  description: string | null;
  villaType: string | null;
  items: { section: string; label: string; itemType: string; isRequired: boolean }[];
}

const EMPTY: Item = { section: "General", label: "", itemType: "checkbox", isRequired: true };
const typeOf = (t: string): ItemType => ITEM_TYPES.find(([key]) => key === t)?.[0] ?? "checkbox";

/** The record needs a unique code; people never see it. */
const codeOf = (name: string) =>
  `list_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60)}_${Date.now().toString(36)}`.replace(/_+/g, "_");

/** A new checklist, or the one in `template`. */
export function ChecklistWindow({ template, onClose }: { template?: ChecklistTemplate; onClose: () => void }) {
  const router = useRouter();
  const [items, setItems] = React.useState<Item[]>(
    template?.items.length ? template.items.map((it) => ({ section: it.section, label: it.label, itemType: typeOf(it.itemType), isRequired: it.isRequired })) : [EMPTY],
  );
  const [pending, start] = React.useTransition();
  const [err, setErr] = React.useState<string | null>(null);
  const setItem = (i: number, patch: Partial<Item>) => setItems((xs) => xs.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    const fd = new FormData(e.currentTarget);
    const text = (name: string) => String(fd.get(name) ?? "").trim();
    const steps = items.map((it) => ({ ...it, section: it.section.trim() || "General", label: it.label.trim() })).filter((it) => it.label);
    if (steps.length === 0) return setErr("Write at least one step.");
    const values = { name: text("name"), category: text("category"), description: text("description") || undefined, villaType: text("villaType") || undefined, items: steps };
    start(async () => {
      const r = template ? await editChecklistTemplateAction({ id: template.id, ...values }) : await createChecklistTemplateAction({ key: codeOf(values.name), ...values });
      if (!r.ok) return setErr(r.error ?? "The checklist was not saved.");
      onClose();
      router.refresh();
    });
  }

  return (
    <EntityModal open onClose={onClose} title={template ? "Change the checklist" : "New checklist"} size="lg">
      <form onSubmit={submit} className="pop-form">
        <Field label="Name" required>
          <input name="name" required minLength={2} defaultValue={template?.name} className={inputCls} placeholder="Weekly pool care" />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
          <Field label="Kind of work" required>
            <input name="category" required minLength={2} list="cat-suggest" defaultValue={template?.category} className={inputCls} />
            <datalist id="cat-suggest">
              {CATEGORY_SUGGESTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Only for this type of villa">
            <input name="villaType" defaultValue={template?.villaType ?? ""} className={inputCls} placeholder="All villas" />
          </Field>
        </div>
        <Field label="What it is for">
          <textarea name="description" rows={2} defaultValue={template?.description ?? ""} className={textareaCls} />
        </Field>
        <div className="pop-lines">
          <span className="field-label">Steps</span>
          {items.map((it, i) => (
            <div key={i} className="line">
              <input value={it.section} onChange={(e) => setItem(i, { section: e.target.value })} placeholder="Room" aria-label="Room" className={inputCls} />
              <input value={it.label} onChange={(e) => setItem(i, { label: e.target.value })} placeholder="What to do" aria-label="What to do" className={inputCls} />
              <select value={it.itemType} onChange={(e) => setItem(i, { itemType: typeOf(e.target.value) })} aria-label="How to answer">
                {ITEM_TYPES.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <label className="must">
                <input type="checkbox" checked={it.isRequired} onChange={(e) => setItem(i, { isRequired: e.target.checked })} />
                Required
              </label>
              {items.length > 1 && (
                <button type="button" className="off" aria-label="Remove this step" onClick={() => setItems((xs) => xs.filter((_, idx) => idx !== i))}>
                  ✕
                </button>
              )}
            </div>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setItems((xs) => [...xs, { ...EMPTY, section: xs.at(-1)?.section ?? "General" }])}>
            Add a step
          </button>
        </div>
        {err && (
          <div className="pop-problem" role="alert">
            {err}
          </div>
        )}
        <div className="pop-foot">
          <button type="button" onClick={onClose} disabled={pending} className="btn btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={pending} className="btn btn-primary">
            {pending ? "Saving…" : "Save the checklist"}
          </button>
        </div>
      </form>
    </EntityModal>
  );
}
