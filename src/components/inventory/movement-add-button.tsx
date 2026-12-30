"use client";

import { inputCls, selectCls } from "@/components/admin/form-shell";
import { FormButton, Row } from "@/components/finance/finance-form";
import { createInventoryMovementAction } from "@/features/inventory/actions";
import type { Option } from "./words";

/** Which places each kind of movement needs. The server asks for the same ones. */
const WHAT: Record<string, { label: string; from?: string; to?: string }> = {
  receive: { label: "It arrived", to: "Where you put it" },
  consume: { label: "It was used", from: "Where it was taken from" },
  transfer: { label: "It moved to another place", from: "From", to: "To" },
  damage: { label: "It is damaged", from: "Where it was" },
  write_off: { label: "It is gone, write it off", from: "Where it was" },
  return_to_supplier: { label: "It goes back to the supplier", from: "Where it was" },
  adjust: { label: "The figure here is wrong", to: "In which place" },
};

export function MovementAddButton({ items, locations, className }: { items: Option[]; locations: Option[]; className?: string }) {
  const only = locations.length === 1 ? locations[0]!.id : "";
  return (
    <FormButton
      label="Record a movement"
      className={className}
      title="What happened"
      submit="Save"
      initial={{ movementType: "receive", itemId: "", quantity: "", from: only, to: only, reason: "" }}
      save={async (v) => {
        const fd = new FormData();
        fd.set("movementType", v.movementType);
        fd.set("itemId", v.itemId);
        fd.set("quantity", v.quantity);
        fd.set("reason", v.reason);
        if (WHAT[v.movementType]?.from) fd.set("fromLocationId", v.from);
        if (WHAT[v.movementType]?.to) fd.set("toLocationId", v.to);
        const res = await createInventoryMovementAction(null, fd);
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    >
      {(v, set) => {
        const what = WHAT[v.movementType]!;
        const places = (key: "from" | "to", label: string) => (
          <Row label={label}>
            <select required className={selectCls} value={v[key]} onChange={(e) => set({ [key]: e.target.value })}>
              <option value="" disabled>
                Choose a place
              </option>
              {locations
                .filter((l) => !(what.from && what.to) || l.id !== (key === "from" ? v.to : v.from) || l.id === v[key])
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
            </select>
          </Row>
        );
        const signed = v.movementType === "adjust";
        return (
          <>
            <Row label="What happened" wide>
              <select className={selectCls} value={v.movementType} onChange={(e) => set({ movementType: e.target.value })}>
                {Object.entries(WHAT).map(([key, w]) => (
                  <option key={key} value={key}>
                    {w.label}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Item">
              <select required className={selectCls} value={v.itemId} onChange={(e) => set({ itemId: e.target.value })}>
                <option value="" disabled>
                  Choose an item
                </option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={signed ? "How many more or fewer" : "How many"} hint={signed ? "Write -2 if there are two fewer than here" : undefined}>
              <input required type="number" step="any" min={signed ? undefined : 0.001} className={inputCls} value={v.quantity} onChange={(e) => set({ quantity: e.target.value })} />
            </Row>
            {what.from && places("from", what.from)}
            {what.to && places("to", what.to)}
            <Row label="Note" wide>
              <input maxLength={2000} className={inputCls} value={v.reason} onChange={(e) => set({ reason: e.target.value })} />
            </Row>
          </>
        );
      }}
    </FormButton>
  );
}
