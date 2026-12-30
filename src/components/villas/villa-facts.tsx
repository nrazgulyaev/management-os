"use client";

import * as React from "react";
import { FormButton } from "@/components/finance/finance-form";
import { AC_KEYS, AC_KINDS, AC_MAX, type AcCount, type AcKind } from "@/features/villas/ac-pure";
import { saveVillaFactsAction } from "@/features/villas/facts-actions";

export interface VillaFacts {
  id: string;
  code: string;
  name: string | null;
  areaSqm: number | null;
  ac: AcCount[];
}
type AcInput = Record<AcKind, string>;

export const emptyAc = (): AcInput => ({ split: "", multi_split: "", cassette: "", ducted: "" });
export const acInput = (list: readonly AcCount[]): AcInput => ({ ...emptyAc(), ...Object.fromEntries(list.map((a) => [a.kind, String(a.units)])) });

/** How many air conditioners of each kind. With `named`, the fields are posted with the form. */
export function AcFields({ value, onChange, named, label = "Air conditioners" }: { value: AcInput; onChange: (v: AcInput) => void; named?: boolean; label?: string }) {
  return (
    <fieldset className="ac-fields">
      <legend>{label}</legend>
      {AC_KEYS.map((k) => (
        <label key={k}>
          <span>{AC_KINDS[k]}</span>
          <input name={named ? `ac_${k}` : undefined} type="number" inputMode="numeric" min={0} max={AC_MAX} value={value[k]} placeholder="0" onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
        </label>
      ))}
    </fieldset>
  );
}

/** The fields inside a plain server form. */
export function AcFormFields({ initial }: { initial: AcCount[] }) {
  const [v, setV] = React.useState(() => acInput(initial));
  return <AcFields named value={v} onChange={setV} label="Air conditioners, how many of each kind" />;
}

/** Area and air conditioners of several villas in one window. */
export function VillaFactsButton({ villas, label, className }: { villas: VillaFacts[]; label: string; className?: string }) {
  return (
    <FormButton
      label={label}
      className={className}
      size="lg"
      title="Area and air conditioners"
      description="The service charge is split by area, and air conditioner care is counted by unit. Leave a villa empty if you do not know yet."
      submit="Save"
      initial={{ rows: villas.map((v) => ({ id: v.id, area: v.areaSqm === null ? "" : String(v.areaSqm), ac: acInput(v.ac) })) }}
      save={(v) => saveVillaFactsAction(v.rows)}
    >
      {(v, set) =>
        villas.map((villa, i) => {
          const row = v.rows[i];
          const put = (part: Partial<typeof row>) => set({ rows: v.rows.map((r, n) => (n === i ? { ...r, ...part } : r)) });
          return (
            <section key={villa.id} className="villa-facts" data-wide>
              <h3>
                {villa.code} {villa.name && <small>{villa.name}</small>}
              </h3>
              <label>
                <span>Area, m²</span>
                <input inputMode="decimal" value={row.area} maxLength={9} onChange={(e) => put({ area: e.target.value })} aria-label={`Area of ${villa.code}, square metres`} />
              </label>
              <AcFields value={row.ac} onChange={(ac) => put({ ac })} label={`Air conditioners in ${villa.code}`} />
            </section>
          );
        })
      }
    </FormButton>
  );
}
