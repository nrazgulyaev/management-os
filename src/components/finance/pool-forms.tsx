"use client";

import * as React from "react";
import { FormButton, Row } from "@/components/finance/finance-form";
import { createPoolAction, editPoolAction, setPoolVillasAction } from "@/features/villa-pools/actions";
import type { PoolableVilla } from "@/features/villa-pools/pure";

const beds = (n: number) => (n > 0 ? `${n} ${n === 1 ? "bedroom" : "bedrooms"}` : "size not set");

function Pick({ villas, value, busy, onChange }: { villas: PoolableVilla[]; value: string[]; busy?: Record<string, string>; onChange: (ids: string[]) => void }) {
  return (
    <fieldset className="fin-choice pool-pick">
      <legend>Villas</legend>
      <div>
        {villas.map((v) => (
          <label key={v.id}>
            <input type="checkbox" checked={value.includes(v.id)} disabled={Boolean(busy?.[v.id])} onChange={(e) => onChange(e.target.checked ? [...value, v.id] : value.filter((id) => id !== v.id))} />
            <b>{v.code}</b> {busy?.[v.id] ? `in ${busy[v.id]}` : beds(v.bedrooms)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface Terms {
  name: string;
  cleaningsPerWeek: string;
  extraCleaning: string;
}
function TermRows({ v, set, fixed }: { v: Terms; set: (part: Partial<Terms>) => void; fixed?: boolean }) {
  return (
    <>
      <Row label="Cleanings a week for each villa" hint={fixed ? "Set in the service charge of the complex." : "If the complex bills a service charge, the number set there is used."}>
        <input value={v.cleaningsPerWeek} inputMode="decimal" disabled={fixed} onChange={(e) => set({ cleaningsPerWeek: e.target.value })} required />
      </Row>
      <Row label="Price of one cleaning above that, IDR" hint="Split between the pool every month. Leave empty to charge nothing.">
        <input value={v.extraCleaning} inputMode="numeric" placeholder="250,000" onChange={(e) => set({ extraCleaning: e.target.value })} />
      </Row>
    </>
  );
}

export function CreatePoolButton({ label, className, villas, busy, today, start }: { label: string; className?: string; villas: PoolableVilla[]; busy: Record<string, string>; today: string; start?: { name: string; projectId: string; villaIds: string[] } }) {
  const projects = [...new Map(villas.map((v) => [v.projectId, v.projectName]))];
  return (
    <FormButton
      label={label}
      className={className}
      size="lg"
      title="New rental pool"
      description="Villas in a pool share their income and guest costs equally, whichever of them was booked."
      submit="Create pool"
      initial={{ name: start?.name ?? "", projectId: start?.projectId ?? projects[0]?.[0] ?? "", villaIds: start?.villaIds ?? ([] as string[]), from: `${today.slice(0, 7)}-01`, cleaningsPerWeek: "2", extraCleaning: "" }}
      save={createPoolAction}
    >
      {(v, set) => (
        <>
          <Row label="Name">
            <input value={v.name} maxLength={80} placeholder="2-bedroom villas" onChange={(e) => set({ name: e.target.value })} required />
          </Row>
          <Row label="Complex">
            <select value={v.projectId} onChange={(e) => set({ projectId: e.target.value, villaIds: [] })}>
              {projects.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Row>
          <Pick villas={villas.filter((x) => x.projectId === v.projectId)} value={v.villaIds} busy={busy} onChange={(villaIds) => set({ villaIds })} />
          <Row label="Shares from" hint="Guests who arrive on this day or later count for the pool.">
            <input type="date" value={v.from} onChange={(e) => set({ from: e.target.value })} required />
          </Row>
          <span aria-hidden />
          <TermRows v={v} set={set} />
        </>
      )}
    </FormButton>
  );
}

export function EditPoolButton({ poolId, terms, normInCharge }: { poolId: string; terms: Terms; normInCharge: boolean }) {
  return (
    <FormButton label="Edit" className="btn btn-ghost" title={terms.name} description="A new price or norm applies to months that have no approved statement yet." submit="Save" initial={terms} save={(v) => editPoolAction({ poolId, ...v })}>
      {(v, set) => (
        <>
          <Row label="Name" wide>
            <input value={v.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} required />
          </Row>
          <TermRows v={v} set={set} fixed={normInCharge} />
        </>
      )}
    </FormButton>
  );
}

export function PoolVillasButton({ poolId, name, villas, busy, current, today }: { poolId: string; name: string; villas: PoolableVilla[]; busy: Record<string, string>; current: string[]; today: string }) {
  return (
    <FormButton
      label="Change villas"
      className="btn btn-secondary"
      size="lg"
      title={name}
      description="Tick the villas that share from the day below. What was shared before that day stays as it was."
      submit="Save"
      initial={{ villaIds: current, day: `${today.slice(0, 7)}-01` }}
      save={(v) => setPoolVillasAction({ poolId, ...v })}
    >
      {(v, set) => (
        <>
          <Pick villas={villas} value={v.villaIds} busy={busy} onChange={(villaIds) => set({ villaIds })} />
          <Row label="From this day" hint="A villa you take out has its last day in the pool the day before.">
            <input type="date" value={v.day} onChange={(e) => set({ day: e.target.value })} required />
          </Row>
        </>
      )}
    </FormButton>
  );
}
