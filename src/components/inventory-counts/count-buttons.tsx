"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { inputCls, selectCls } from "@/components/admin/form-shell";
import { ActButton, FormButton, Problem, Row } from "@/components/finance/finance-form";
import type { Option } from "@/components/inventory/words";
import {
  approveInventoryCountAction,
  cancelInventoryCountAction,
  createInventoryCountAction,
  submitInventoryCountAction,
  updateInventoryCountLineAction,
} from "@/features/inventory/counts-actions";
import type { ActionResult } from "@/features/projects/actions";

async function send(act: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>, values: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  const res = await act(null, fd);
  return res.ok ? { ok: true as const, to: res.redirectTo } : { ok: false as const, error: res.error ?? "That did not work. Try again." };
}

export function CountAddButton({ locations }: { locations: Option[] }) {
  const router = useRouter();
  return (
    <FormButton
      label="Start a count"
      title="Start a count"
      description="We list what should be in that place, you write down what is really there."
      submit="Start"
      initial={{ locationId: locations.length === 1 ? locations[0]!.id : "", notes: "" }}
      save={async (v) => {
        const res = await send(createInventoryCountAction, v);
        if (res.ok && res.to) router.push(res.to);
        return res;
      }}
    >
      {(v, set) => (
        <>
          <Row label="Which place" wide>
            <select required className={selectCls} value={v.locationId} onChange={(e) => set({ locationId: e.target.value })}>
              <option value="" disabled>
                Choose a place
              </option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Note" wide>
            <input maxLength={2000} className={inputCls} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function CountActions({ id, status, canApprove, off }: { id: string; status: string; canApprove: boolean; off: number }) {
  return (
    <>
      {status === "draft" && <ActButton label="I have counted everything" className="btn btn-primary" act={() => send(submitInventoryCountAction, { id })} />}
      {status === "submitted" && canApprove && (
        <ActButton
          label={off > 0 ? "Correct the stock" : "All is right"}
          className="btn btn-primary"
          sure={off > 0 ? `The stock of ${off} ${off === 1 ? "item" : "items"} will change to what was counted.` : undefined}
          act={() => send(approveInventoryCountAction, { id })}
        />
      )}
      {(status === "draft" || status === "submitted") && (
        <ActButton label="Drop this count" className="btn btn-ghost" sure="The figures written here will not be used. The stock stays as it is." act={() => send(cancelInventoryCountAction, { id })} />
      )}
    </>
  );
}

/** Saved when the person leaves the box, so a count can be stopped and continued. */
export function CountedInput({ lineId, name, counted }: { lineId: string; name: string; counted: number }) {
  const router = useRouter();
  const [value, setValue] = React.useState(String(counted));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const save = () => {
    if (value.trim() === "") return setValue(String(counted));
    if (Number(value) === counted) return;
    start(async () => {
      setError(null);
      const res = await send(updateInventoryCountLineAction, { lineId, countedQuantity: value }).catch(() => ({ ok: false as const, error: "Not saved. Try again." }));
      if (!res.ok) return setError(res.error);
      router.refresh();
    });
  };
  return (
    <span className="counted" data-busy={busy || undefined}>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        min={0}
        aria-label={`Counted: ${name}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      <Problem>{error}</Problem>
    </span>
  );
}
