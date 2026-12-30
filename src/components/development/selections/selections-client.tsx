"use client";

import { askConfirm } from "@/components/ui/ask";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import {
  archiveSelectionCategory,
  archiveSelectionOption,
  createDraftChangeOrderForVariation,
  createSelectionCategory,
  createSelectionOption,
  resolveContractVariation,
  reviewUnitSelection,
  updateSelectionCategory,
  updateSelectionOption,
} from "@/lib/development/server/selections/selection-actions";

type R = { ok: boolean; error?: string };

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T extends R>(fn: () => Promise<T>, onOk?: (r: T) => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else onOk?.(r);
      router.refresh();
    });
  };
  return { pending, error, run };
}

export interface ClientOption {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceUsd: string; // dollars, e.g. "1500" or "3200.50"
  priceLabel: string;
  costEstimateUsd: string | null;
  leadTimeDays: number | null;
  unitTypeIds: string[];
}
export interface ClientCategory {
  id: string;
  name: string;
  description: string | null;
  deadline: string | null;
  deadlineLabel: string;
  locked: boolean;
  options: ClientOption[];
}
export interface UnitTypeOpt {
  id: string;
  name: string;
}

export function NewCategoryForm({ projectId }: { projectId: string }) {
  const { pending, error, run } = useRun();
  const [name, setName] = useState("");
  const [deadline, setDeadline] = useState("");
  return (
    <form
      className="card p-4 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => createSelectionCategory({ projectId, name, deadline: deadline || null }),
          () => {
            setName("");
            setDeadline("");
          },
        );
      }}
    >
      <span className="label">New selection category</span>
      <div className="grid grid-cols-1 md:grid-cols-[1fr_200px_auto] gap-3 items-end">
        <Field label="Category" hint="e.g. Flooring, Kitchen, Pool tiles">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
        </Field>
        <Field label="Buyer deadline" hint="Last day buyers can choose. Empty = open.">
          <input type="date" className={inputCls} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
        <Button type="submit" disabled={pending || !name.trim()}>
          {pending ? "Adding…" : "Add category"}
        </Button>
      </div>
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </form>
  );
}

function OptionForm({
  categoryId,
  unitTypes,
  initial,
  onDone,
}: {
  categoryId: string;
  unitTypes: UnitTypeOpt[];
  initial?: ClientOption;
  onDone: () => void;
}) {
  const { pending, error, run } = useRun();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl ?? "");
  const [priceUsd, setPriceUsd] = useState(initial?.priceUsd ?? "0");
  const [costUsd, setCostUsd] = useState(initial?.costEstimateUsd ?? "");
  const [lead, setLead] = useState(initial?.leadTimeDays != null ? String(initial.leadTimeDays) : "");
  const [types, setTypes] = useState<string[]>(initial?.unitTypeIds ?? []);
  return (
    <form
      className="border-t border-line-soft p-4 flex flex-col gap-3 bg-inset"
      onSubmit={(e) => {
        e.preventDefault();
        const base = {
          name,
          description: description || null,
          imageUrl: imageUrl || null,
          priceUsd: priceUsd || "0",
          costEstimateUsd: costUsd || null,
          leadTimeDays: lead === "" ? null : Number(lead),
          unitTypeIds: types,
        };
        run(
          () => (initial ? updateSelectionOption({ ...base, optionId: initial.id }) : createSelectionOption({ ...base, categoryId })),
          onDone,
        );
      }}
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Field label="Option name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required />
        </Field>
        <Field label="Upgrade price (USD)" hint="0 = included in the base price.">
          <input className={inputCls} inputMode="decimal" value={priceUsd} onChange={(e) => setPriceUsd(e.target.value)} />
        </Field>
        <Field label="Our cost estimate (USD)" hint="Optional. Used for a draft change order only.">
          <input className={inputCls} inputMode="decimal" value={costUsd} onChange={(e) => setCostUsd(e.target.value)} />
        </Field>
        <Field label="Lead time (days)">
          <input className={inputCls} type="number" min={0} max={1000} value={lead} onChange={(e) => setLead(e.target.value)} />
        </Field>
        <Field label="Image link" hint="https link to a picture of the option.">
          <input className={inputCls} value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://…" />
        </Field>
        <Field label="Applies to unit types" hint="None ticked = all unit types.">
          <div className="flex flex-wrap gap-3 text-[13px] pt-2">
            {unitTypes.length === 0 && <span className="text-ink-3">No unit types defined for this project.</span>}
            {unitTypes.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={types.includes(t.id)}
                  onChange={(e) => setTypes((cur) => (e.target.checked ? [...cur, t.id] : cur.filter((x) => x !== t.id)))}
                />
                {t.name}
              </label>
            ))}
          </div>
        </Field>
      </div>
      <Field label="Description">
        <textarea className={textareaCls} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
      </Field>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending || !name.trim()}>
          {pending ? "Saving…" : initial ? "Save option" : "Add option"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {error && <span className="text-[12px] text-danger">{error}</span>}
      </div>
    </form>
  );
}

export function CategoryCard({ category, unitTypes }: { category: ClientCategory; unitTypes: UnitTypeOpt[] }) {
  const { pending, error, run } = useRun();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editCat, setEditCat] = useState(false);
  const [name, setName] = useState(category.name);
  const [deadline, setDeadline] = useState(category.deadline ?? "");
  return (
    <section className="card p-0 overflow-hidden">
      <div className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="row-title">{category.name}</div>
          <div className="text-[12px] text-ink-3">
            {category.deadline ? (category.locked ? `Closed since ${category.deadlineLabel}` : `Buyers choose until ${category.deadlineLabel}`) : "No deadline set"}
            {" · "}
            {category.options.length} option{category.options.length === 1 ? "" : "s"}
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEditCat((v) => !v)}>
            Edit
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            Add option
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={async () => {
              if ((await askConfirm(`Archive category "${category.name}"?`, "Archive"))) run(() => archiveSelectionCategory({ categoryId: category.id }));
            }}
          >
            Archive
          </Button>
        </div>
      </div>
      {editCat && (
        <form
          className="border-t border-line-soft p-4 bg-inset grid grid-cols-1 md:grid-cols-[1fr_200px_auto] gap-3 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => updateSelectionCategory({ categoryId: category.id, name, description: category.description, deadline: deadline || null }), () => setEditCat(false));
          }}
        >
          <Field label="Category">
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
          </Field>
          <Field label="Buyer deadline" hint="Past date closes the category.">
            <input type="date" className={inputCls} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
          <Button type="submit" size="sm" disabled={pending}>
            Save
          </Button>
        </form>
      )}
      {error && <p className="px-4 pb-2 text-[12px] text-danger">{error}</p>}
      <ul className="divide-y divide-line-soft border-t border-line-soft">
        {category.options.length === 0 && <li className="p-4 text-[13px] text-ink-3">No options yet. Add the included option first, then the upgrades.</li>}
        {category.options.map((o) => (
          <li key={o.id}>
            {editing === o.id ? (
              <OptionForm categoryId={category.id} unitTypes={unitTypes} initial={o} onDone={() => setEditing(null)} />
            ) : (
              <div className="p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="flex gap-3 min-w-0">
                  {o.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={o.imageUrl} alt="" className="h-14 w-14 rounded object-cover border border-line-soft" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] text-ink">
                      {o.name} <span className="num ml-2">{o.priceLabel}</span>
                    </div>
                    {o.description && <div className="text-[12px] text-ink-3 mt-0.5">{o.description}</div>}
                    <div className="text-[11px] text-ink-3 mt-0.5">
                      {o.leadTimeDays != null ? `${o.leadTimeDays} days lead time` : "No lead time"}
                      {o.unitTypeIds.length > 0 ? ` · ${o.unitTypeIds.length} unit type${o.unitTypeIds.length === 1 ? "" : "s"}` : " · all unit types"}
                      {o.costEstimateUsd ? ` · cost est. $${o.costEstimateUsd}` : ""}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(o.id)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={async () => {
                      if ((await askConfirm(`Archive option "${o.name}"?`, "Archive"))) run(() => archiveSelectionOption({ optionId: o.id }));
                    }}
                  >
                    Archive
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {adding && <OptionForm categoryId={category.id} unitTypes={unitTypes} onDone={() => setAdding(false)} />}
    </section>
  );
}

export function ReviewButtons({ selectionId }: { selectionId: string }) {
  const { pending, error, run } = useRun();
  const [note, setNote] = useState("");
  return (
    <div className="flex flex-col gap-1 items-end">
      <div className="flex items-center gap-2">
        <input className={inputCls + " !h-8 w-48"} placeholder="Note (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        <Button size="sm" disabled={pending} onClick={() => run(() => reviewUnitSelection({ selectionId, decision: "approve", note: note || null }))}>
          Approve
        </Button>
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => reviewUnitSelection({ selectionId, decision: "reject", note: note || null }))}>
          Reject
        </Button>
      </div>
      {error && <span className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}

export function VariationActions({ variationId, pending: isPending, hasChangeOrder }: { variationId: string; pending: boolean; hasChangeOrder: boolean }) {
  const { pending, error, run } = useRun();
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1 items-end">
      <div className="flex items-center gap-2">
        {!hasChangeOrder && isPending && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => createDraftChangeOrderForVariation({ variationId }))}>
            Draft change order
          </Button>
        )}
        {isPending && !open && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            Record outcome
          </Button>
        )}
      </div>
      {open && (
        <div className="flex items-center gap-2">
          <select className={selectCls + " !h-8"} id={`res-${variationId}`} defaultValue="amended" onChange={() => undefined}>
            <option value="amended">Contract amended</option>
            <option value="cancelled">Cancel variation</option>
          </select>
          <input className={inputCls + " !h-8 w-44"} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button
            size="sm"
            disabled={pending}
            onClick={() => {
              const sel = document.getElementById(`res-${variationId}`) as HTMLSelectElement | null;
              run(() => resolveContractVariation({ variationId, status: sel?.value === "cancelled" ? "cancelled" : "amended", note: note || null }), () => setOpen(false));
            }}
          >
            Save
          </Button>
        </div>
      )}
      {error && <span className="text-[12px] text-danger">{error}</span>}
    </div>
  );
}
