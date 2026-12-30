"use client";

/**
 * New backend + UI — create a checklist template (header + items) in one
 * modal. createChecklistTemplateAction is newly authored; the checklists
 * page had no create path.
 */

import { EntityModal } from "@/components/forms/entity-modal";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createChecklistTemplateAction } from "@/features/operations/actions";

const ITEM_TYPES = [
  "checkbox",
  "photo_required",
  "number",
  "text",
  "pass_fail",
] as const;
type ItemType = (typeof ITEM_TYPES)[number];

interface Item {
  section: string;
  label: string;
  itemType: ItemType;
  isRequired: boolean;
}

const inputCls = "w-full rounded border border-line-soft bg-surface px-2 py-1 text-sm";

const CATEGORY_SUGGESTIONS = ["AC", "Pool", "Electrical", "Landscaping", "Housekeeping"];

export function ChecklistTemplateAddButton() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [items, setItems] = React.useState<Item[]>([
    { section: "General", label: "", itemType: "checkbox", isRequired: true },
  ]);
  const [pending, start] = React.useTransition();
  const [err, setErr] = React.useState<string | null>(null);

  function setItem(i: number, patch: Partial<Item>) {
    setItems((xs) => xs.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    const fd = new FormData(e.currentTarget);
    const cleanItems = items
      .filter((it) => it.label.trim() && it.section.trim())
      .map((it) => ({
        section: it.section.trim(),
        label: it.label.trim(),
        itemType: it.itemType,
        isRequired: it.isRequired,
      }));
    if (cleanItems.length === 0) {
      setErr("Add at least one item with a section + label.");
      return;
    }
    start(async () => {
      const r = await createChecklistTemplateAction({
        key: (fd.get("key") ?? "").toString().trim(),
        name: (fd.get("name") ?? "").toString().trim(),
        category: (fd.get("category") ?? "").toString().trim(),
        description: (fd.get("description") ?? "").toString().trim() || undefined,
        villaType: (fd.get("villaType") ?? "").toString().trim() || undefined,
        items: cleanItems,
      });
      if (!r.ok) {
        setErr(r.error ?? "Could not create template.");
        return;
      }
      setOpen(false);
      setItems([{ section: "General", label: "", itemType: "checkbox", isRequired: true }]);
      router.refresh();
    });
  }

  return (
    <>
      <Button type="button" onClick={() => { setErr(null); setOpen(true); }}>
        <Plus className="w-4 h-4" strokeWidth={1.75} />
        New template
      </Button>
      {open && (
        <EntityModal open onClose={() => setOpen(false)} title="New checklist template" size="lg">
            <form onSubmit={submit} className="pop-form">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
                <L label="Key" required>
                  <input name="key" required className={inputCls} placeholder="pool_weekly" />
                </L>
                <L label="Name" required>
                  <input name="name" required minLength={2} className={inputCls} placeholder="Pool — weekly service" />
                </L>
                <L label="Category" required>
                  <input name="category" required list="cat-suggest" className={inputCls} placeholder="Pool" />
                  <datalist id="cat-suggest">
                    {CATEGORY_SUGGESTIONS.map((c) => <option key={c} value={c} />)}
                  </datalist>
                </L>
                <L label="Villa type">
                  <input name="villaType" className={inputCls} placeholder="optional" />
                </L>
              </div>
              <L label="Description" span2>
                <textarea name="description" rows={2} className={inputCls} />
              </L>

              <div className="pop-lines">
                <span className="field-label">What to check</span>
                {items.map((it, i) => (
                  <div key={i} className="line">
                    <input value={it.section} onChange={(e) => setItem(i, { section: e.target.value })} placeholder="Section" aria-label="Section" className={inputCls} />
                    <input value={it.label} onChange={(e) => setItem(i, { label: e.target.value })} placeholder="What to check" aria-label="What to check" className={inputCls} />
                    <select value={it.itemType} onChange={(e) => setItem(i, { itemType: e.target.value as ItemType })}>
                      {ITEM_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}
                    </select>
                    <label className="must">
                      <input type="checkbox" checked={it.isRequired} onChange={(e) => setItem(i, { isRequired: e.target.checked })} />
                      Required
                    </label>
                    {items.length > 1 && (
                      <button type="button" className="off" aria-label="Remove this line" onClick={() => setItems((xs) => xs.filter((_, idx) => idx !== i))}>✕</button>
                    )}
                  </div>
                ))}
                <button type="button" className="btn btn-secondary btn-sm"
                  onClick={() => setItems((xs) => [...xs, { section: xs[xs.length - 1]?.section ?? "General", label: "", itemType: "checkbox", isRequired: true }])}>
                  Add a line
                </button>
              </div>

              {err && <div className="pop-problem">{err}</div>}
              <div className="pop-foot">
                <button type="button" onClick={() => setOpen(false)} disabled={pending}
                  className="btn btn-secondary">Cancel</button>
                <button type="submit" disabled={pending}
                  className="btn btn-primary">{pending ? "Creating…" : "Create template"}</button>
              </div>
            </form>
        </EntityModal>
      )}
    </>
  );
}

function L({ label, required, span2, children }: { label: string; required?: boolean; span2?: boolean; children: React.ReactNode }) {
  return (
    <label className={`flex flex-col gap-2 text-sm font-medium text-ink-secondary ${span2 ? "sm:col-span-2" : ""}`}>
      <span>{label}{required && <span className="text-danger"> *</span>}</span>
      {children}
    </label>
  );
}
