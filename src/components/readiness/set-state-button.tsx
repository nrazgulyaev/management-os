"use client";

import { FormButton, Row } from "@/components/finance/finance-form";
import { setVillaReadinessAction } from "@/features/readiness/actions";
import { READY } from "./words";

export function SetStateButton({ villas, villaId = "", now = "", label = "Change the state", className }: { villas: { id: string; label: string }[]; villaId?: string; now?: string; label?: string; className?: string }) {
  return (
    <FormButton
      label={label}
      className={className}
      title="State of the villa"
      submit="Save"
      size="sm"
      initial={{ villaId, state: now, notes: "" }}
      save={async (v) => {
        const fd = new FormData();
        fd.set("villaId", v.villaId);
        fd.set("readinessStatus", v.state);
        fd.set("notes", v.notes);
        const res = await setVillaReadinessAction(null, fd);
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    >
      {(v, set) => (
        <>
          <Row label="Villa" wide>
            <select required value={v.villaId} onChange={(e) => set({ villaId: e.target.value })}>
              <option value="">Choose</option>
              {villas.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Now it is" wide>
            <select required value={v.state} onChange={(e) => set({ state: e.target.value })}>
              <option value="">Choose</option>
              {Object.entries(READY).map(([k, s]) => (
                <option key={k} value={k}>
                  {s.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Note" hint="For example, what is broken" wide>
            <textarea rows={2} maxLength={400} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}
