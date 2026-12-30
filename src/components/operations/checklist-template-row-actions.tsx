"use client";

/**
 * Edit + delete controls for a checklist template row. Mirrors the create
 * modal in checklist-template-add-button.tsx but pre-fills the header +
 * item set from the existing template, and posts to
 * editChecklistTemplateAction. Delete blocks/soft-archives server-side when
 * runs exist; the button just confirms + calls deleteChecklistTemplateAction.
 *
 * The unique `key` is immutable (it anchors preventive-schedule references),
 * so it's shown read-only here.
 */

import { EntityModal } from "@/components/forms/entity-modal";
import { askConfirm } from "@/components/ui/ask";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import {
  editChecklistTemplateAction,
  deleteChecklistTemplateAction,
} from "@/features/operations/actions";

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

export interface ChecklistTemplateRowActionsProps {
  id: string;
  templateKey: string;
  name: string;
  category: string;
  description: string | null;
  villaType: string | null;
  items: { section: string; label: string; itemType: string; isRequired: boolean }[];
}

const inputCls = "w-full rounded border border-line-soft bg-surface px-2 py-1 text-sm";

function normType(t: string): ItemType {
  return (ITEM_TYPES as readonly string[]).includes(t) ? (t as ItemType) : "checkbox";
}

export function ChecklistTemplateRowActions({
  id,
  templateKey,
  name,
  category,
  description,
  villaType,
  items: initialItems,
}: ChecklistTemplateRowActionsProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [items, setItems] = React.useState<Item[]>(
    initialItems.length
      ? initialItems.map((it) => ({
          section: it.section,
          label: it.label,
          itemType: normType(it.itemType),
          isRequired: it.isRequired,
        }))
      : [{ section: "General", label: "", itemType: "checkbox", isRequired: true }],
  );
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
      const r = await editChecklistTemplateAction({
        id,
        name: (fd.get("name") ?? "").toString().trim(),
        category: (fd.get("category") ?? "").toString().trim(),
        description: (fd.get("description") ?? "").toString().trim() || undefined,
        villaType: (fd.get("villaType") ?? "").toString().trim() || undefined,
        items: cleanItems,
      });
      if (!r.ok) {
        setErr(r.error ?? "Could not save the template.");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  async function onDelete() {
    if (
      !(await askConfirm(`Delete template "${name}"? If checklists already used it, it is archived instead.`, "Delete", { danger: true }))
    ) {
      return;
    }
    start(async () => {
      const r = await deleteChecklistTemplateAction({ id });
      if (!r.ok) {
        setErr(r.error ?? "Could not delete the template.");
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => {
          setErr(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-line-soft bg-surface hover:bg-muted/50"
      >
        <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
        Edit
      </button>
      <button
        type="button"
        onClick={onDelete}
        disabled={pending}
        className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-line-soft bg-surface text-danger hover:bg-muted/50 disabled:opacity-50"
      >
        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        Delete
      </button>
      {err && !open && <span className="text-xs text-danger">{err}</span>}

      {open && (
        <EntityModal open onClose={() => setOpen(false)} title="Edit checklist template" size="lg">
            <form onSubmit={submit} className="pop-form">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5">
                <L label="Key">
                  <input
                    value={templateKey}
                    readOnly
                    disabled
                    className={`${inputCls} opacity-60`}
                  />
                </L>
                <L label="Name" required>
                  <input
                    name="name"
                    required
                    minLength={2}
                    defaultValue={name}
                    className={inputCls}
                  />
                </L>
                <L label="Category" required>
                  <input
                    name="category"
                    required
                    defaultValue={category}
                    className={inputCls}
                  />
                </L>
                <L label="Villa type">
                  <input
                    name="villaType"
                    defaultValue={villaType ?? ""}
                    className={inputCls}
                    placeholder="optional"
                  />
                </L>
              </div>
              <L label="Description" span2>
                <textarea
                  name="description"
                  rows={2}
                  defaultValue={description ?? ""}
                  className={inputCls}
                />
              </L>

              <div className="pop-lines">
                <span className="field-label">What to check</span>
                {items.map((it, i) => (
                  <div
                    key={i}
                    className="line"
                  >
                    <input
                      value={it.section}
                      onChange={(e) => setItem(i, { section: e.target.value })}
                      placeholder="Section" aria-label="Section"
                      className={inputCls}
                    />
                    <input
                      value={it.label}
                      onChange={(e) => setItem(i, { label: e.target.value })}
                      placeholder="What to check" aria-label="What to check"
                      className={inputCls}
                    />
                    <select
                      value={it.itemType}
                      onChange={(e) => setItem(i, { itemType: e.target.value as ItemType })}
                    >
                      {ITEM_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t.replace(/_/g, " ")}
                        </option>
                      ))}
                    </select>
                    <label className="must">
                      <input
                        type="checkbox"
                        checked={it.isRequired}
                        onChange={(e) => setItem(i, { isRequired: e.target.checked })}
                      />
                      Required
                    </label>
                    {items.length > 1 && (
                      <button
                        type="button"
                        className="off" aria-label="Remove this line"
                        onClick={() => setItems((xs) => xs.filter((_, idx) => idx !== i))}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    setItems((xs) => [
                      ...xs,
                      {
                        section: xs[xs.length - 1]?.section ?? "General",
                        label: "",
                        itemType: "checkbox",
                        isRequired: true,
                      },
                    ])
                  }
                >
                  Add a line
                </button>
              </div>

              {err && (
                <div className="pop-problem">
                  {err}
                </div>
              )}
              <div className="pop-foot">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  disabled={pending}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  className="btn btn-primary"
                >
                  {pending ? "Saving…" : "Save changes"}
                </button>
              </div>
            </form>
        </EntityModal>
      )}
    </div>
  );
}

function L({
  label,
  required,
  span2,
  children,
}: {
  label: string;
  required?: boolean;
  span2?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`flex flex-col gap-2 text-sm font-medium text-ink-secondary ${span2 ? "sm:col-span-2" : ""}`}
    >
      <span>
        {label}
        {required && <span className="text-danger"> *</span>}
      </span>
      {children}
    </label>
  );
}
