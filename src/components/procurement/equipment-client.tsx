"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { EntityModal } from "@/components/forms/entity-modal";
import { askConfirm, askText } from "@/components/ui/ask";
import {
  countVillaAction,
  handOutAction,
  removeEquipmentAction,
  reportBrokenAction,
  requestMissingAction,
  saveEquipmentAction,
  startUsualListAction,
  type Result,
} from "@/features/procurement/equipment-actions";
import { PER, PER_KEYS, type Per } from "@/features/procurement/purchase-pure";

/** Runs an action, says what came of it and follows the link it returns. */
function useRun() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  const run = (action: () => Promise<Result>, after?: () => void) => {
    setSaid(null);
    start(async () => {
      const r = await action();
      if (!r.ok) return setSaid({ ok: false, text: r.error });
      if (r.message) setSaid({ ok: true, text: r.message });
      after?.();
      if (r.redirectTo) router.push(r.redirectTo);
      else router.refresh();
    });
  };
  return { pending, run, note: said && <p className="buy-note" role={said.ok ? "status" : "alert"} data-bad={!said.ok || undefined}>{said.text}</p> };
}

export function StartListButton() {
  const { pending, run, note } = useRun();
  return (
    <>
      <button type="button" className="btn btn-accent" disabled={pending} onClick={() => run(startUsualListAction)}>
        {pending ? "Making the list" : "Use the ready list"}
      </button>
      {note}
    </>
  );
}

export function ComplexButtons({ projectId, buy, handOut }: { projectId: string; buy: number; handOut: number }) {
  const { pending, run, note } = useRun();
  if (buy === 0 && handOut === 0) return note;
  return (
    <div className="buy-acts">
      {note}
      {handOut > 0 && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={pending}
          onClick={async () => {
            if (await askConfirm(`Take ${handOut} things from the store to the villas that miss them? Do it when they are really carried over.`, "Yes, carried over")) run(() => handOutAction(projectId));
          }}
        >
          Hand out {handOut} from the store
        </button>
      )}
      {buy > 0 && (
        <button type="button" className="btn btn-accent btn-sm" disabled={pending} onClick={() => run(() => requestMissingAction(projectId))}>
          Buy what is missing
        </button>
      )}
    </div>
  );
}

interface CountRow {
  itemId: string;
  name: string;
  unit: string;
  need: number;
  have: number;
  coming: number;
}

export function VillaCount({ villa, rows, can }: { villa: { id: string; projectId: string; label: string }; rows: CountRow[]; can: { buy: boolean; count: boolean; move: boolean } }) {
  const { pending, run, note } = useRun();
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const value = (r: CountRow) => edits[r.itemId] ?? String(r.have);
  const changed = rows.filter((r) => edits[r.itemId] !== undefined && edits[r.itemId]!.trim() !== "" && Number(edits[r.itemId]) !== r.have);
  const toBuy = rows.some((r) => r.need > r.have + r.coming);

  const broken = async (r: CountRow) => {
    const many = r.have > 1 ? await askText(`${r.name}: how many are broken, lost or worn out?`, { label: "How many", type: "number", value: "1" }) : "1";
    if (many === null) return;
    const reason = await askText("What happened? The owner of the villa may ask about it.", { label: "What happened", type: "note", min: 2, confirmLabel: "Take off the list", placeholder: "Guest burned the sheet with an iron" });
    if (reason !== null) run(() => reportBrokenAction({ villaId: villa.id, itemId: r.itemId, quantity: Number(many), reason }));
  };

  return (
    <>
      <ul className="eq-count">
        {rows.map((r) => {
          const left = Math.max(0, r.need - r.have);
          return (
            <li key={r.itemId} data-tone={left === 0 ? "ok" : r.have > 0 ? "part" : "none"}>
              <div>
                <b>{r.name}</b>
                <small>{left === 0 ? "all there" : `${left} missing${r.coming > 0 ? `, ${r.coming} coming` : ""}`}</small>
              </div>
              <label>
                <input
                  className="input"
                  inputMode="numeric"
                  aria-label={`${r.name}: how many are there`}
                  value={value(r)}
                  disabled={!can.count}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setEdits({ ...edits, [r.itemId]: e.target.value.replace(/[^\d]/g, "") })}
                />
                <span>
                  of {r.need} {r.unit}
                </span>
              </label>
              {can.move && r.have > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => broken(r)}>
                  Broken
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="buy-foot">
        {note}
        {can.count && (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={pending}
              onClick={() => setEdits(Object.fromEntries(rows.map((r) => [r.itemId, String(Math.max(r.need, r.have))])))}
            >
              Everything is there
            </button>
            <button
              type="button"
              className="btn btn-accent"
              disabled={pending || changed.length === 0}
              onClick={() => run(() => countVillaAction({ villaId: villa.id, counts: changed.map((r) => ({ itemId: r.itemId, have: Number(edits[r.itemId]) })) }), () => setEdits({}))}
            >
              {changed.length === 0 ? "Save the count" : `Save ${changed.length} ${changed.length === 1 ? "change" : "changes"}`}
            </button>
          </>
        )}
        {can.buy && toBuy && changed.length === 0 && (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => run(() => requestMissingAction(villa.projectId, villa.id))}>
            Buy what this villa misses
          </button>
        )}
      </div>
    </>
  );
}

const KINDS: Record<string, string> = { linen: "Bed linen", towel: "Towels", amenity: "Bathroom and fragrance", appliance: "Appliances", equipment: "Equipment", furniture: "Furniture", consumable: "Used up quickly" };

export interface ListItem {
  itemId: string;
  name: string;
  itemType: string;
  unit: string;
  per: Per;
  quantity: number;
}

export function EquipmentList({ items, canEdit }: { items: ListItem[]; canEdit: boolean }) {
  const { pending, run, note } = useRun();
  const [edit, setEdit] = React.useState<ListItem | "new" | null>(null);
  const kinds = [...new Set(items.map((i) => i.itemType))];
  const current = edit === "new" ? null : edit;
  return (
    <>
      <div className="eq-list">
        {kinds.map((k) => (
          <section key={k}>
            <h3>{KINDS[k] ?? "Other"}</h3>
            <ul>
              {items
                .filter((i) => i.itemType === k)
                .map((i) => (
                  <li key={i.itemId}>
                    <button type="button" disabled={!canEdit} onClick={() => setEdit(i)}>
                      <span>{i.name}</span>
                      <b>{i.quantity.toLocaleString("en-GB")}</b>
                      <small>{PER[i.per]}</small>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
      {canEdit && (
        <div className="buy-foot">
          {note}
          <button type="button" className="btn btn-secondary" onClick={() => setEdit("new")}>
            Add a thing
          </button>
        </div>
      )}
      <EntityModal open={edit !== null} onClose={() => setEdit(null)} title={current ? current.name : "Add a thing"} size="sm">
        <form
          key={current?.itemId ?? "new"}
          className="buy-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run(
              () =>
                saveEquipmentAction({
                  name: current?.name ?? String(f.get("name")),
                  itemType: (current?.itemType ?? String(f.get("itemType"))) as "equipment",
                  unit: current?.unit ?? String(f.get("unit")),
                  per: String(f.get("per")) as Per,
                  quantity: Number(f.get("quantity")),
                }),
              () => setEdit(null),
            );
          }}
        >
          {!current && (
            <>
              <label data-wide>
                <span>What is it</span>
                <input className="input" name="name" required minLength={2} maxLength={200} placeholder="Beach bag" />
              </label>
              <label>
                <span>Kind</span>
                <select className="select" name="itemType" defaultValue="equipment">
                  {Object.entries(KINDS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Counted in</span>
                <input className="input" name="unit" defaultValue="pcs" required maxLength={20} />
              </label>
            </>
          )}
          <label>
            <span>How many</span>
            <input className="input" type="number" name="quantity" min={0.1} step={0.1} required defaultValue={current?.quantity ?? 1} />
          </label>
          <label>
            <span>For what</span>
            <select className="select" name="per" defaultValue={current?.per ?? "villa"}>
              {PER_KEYS.map((p) => (
                <option key={p} value={p}>
                  {PER[p]}
                </option>
              ))}
            </select>
          </label>
          <div className="buy-foot" data-wide>
            {note}
            {current && (
              <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => run(() => removeEquipmentAction(current.itemId), () => setEdit(null))}>
                Take off the list
              </button>
            )}
            <button className="btn btn-accent" disabled={pending}>
              Save
            </button>
          </div>
        </form>
      </EntityModal>
    </>
  );
}
