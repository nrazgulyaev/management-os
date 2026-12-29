"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { saveCareRulesAction, type CareRules } from "@/features/villa-care/actions";
import { CARE, CARE_KINDS, type CareKind } from "@/features/villa-care/care-plan";
import { RHYTHMS, rhythmLabel } from "@/features/villa-care/rhythm";
import { VillaThumb } from "@/components/dashboard/work-page";
import { CareIcon } from "./care-kind";

export interface CareVillaRow {
  id: string;
  code: string;
  name: string | null;
  photo?: string;
}

/** How often each kind of care repeats, and which villas have it. */
export function CareRulesForm({ initial, villas }: { initial: CareRules; villas: CareVillaRow[] }) {
  const router = useRouter();
  const [rules, setRules] = React.useState(initial);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const change = (kind: CareKind, patch: Partial<CareRules[CareKind]>) => setRules((r) => ({ ...r, [kind]: { ...r[kind], ...patch } }));
  const toggle = (kind: CareKind, id: string) => {
    const has = rules[kind].villaIds.includes(id);
    change(kind, { villaIds: has ? rules[kind].villaIds.filter((v) => v !== id) : [...rules[kind].villaIds, id] });
  };

  return (
    <form
      className="care-form"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await saveCareRulesAction(rules).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
          if (res.ok) router.push("/dashboard/bookings#calendar");
          else setError(res.error);
        });
      }}
    >
      <div className="care-rules">
        {CARE_KINDS.map((k) => (
          <fieldset key={k}>
            <legend>
              <i>
                <CareIcon kind={k} size={22} />
              </i>
              {CARE[k].label}
            </legend>
            <label>
              <span>How often</span>
              <select value={rules[k].everyDays} onChange={(e) => change(k, { everyDays: Number(e.target.value) })}>
                {!RHYTHMS.some((r) => r.days === rules[k].everyDays) && <option value={rules[k].everyDays}>{rhythmLabel(rules[k].everyDays)}</option>}
                {RHYTHMS.map((r) => (
                  <option key={r.days} value={r.days}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Minutes per visit</span>
              <input
                type="number"
                min={15}
                max={480}
                step={5}
                required
                value={rules[k].minutes || ""}
                onChange={(e) => change(k, { minutes: Number(e.target.value) })}
              />
            </label>
            <label className="tick">
              <input type="checkbox" checked={rules[k].withGuests} onChange={(e) => change(k, { withGuests: e.target.checked })} />
              <span>May be done while guests stay</span>
            </label>
          </fieldset>
        ))}
      </div>
      <table className="care-villas">
        <thead>
          <tr>
            <th scope="col">Villa</th>
            {CARE_KINDS.map((k) => (
              <th key={k} scope="col">
                {CARE[k].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {villas.map((v) => (
            <tr key={v.id}>
              <th scope="row">
                <div>
                  <VillaThumb url={v.photo} code={v.code} />
                  <span>
                    <b>{v.name ?? v.code}</b>
                    {v.name && <small>{v.code}</small>}
                  </span>
                </div>
              </th>
              {CARE_KINDS.map((k) => (
                <td key={k}>
                  <label>
                    <input
                      type="checkbox"
                      checked={rules[k].villaIds.includes(v.id)}
                      onChange={() => toggle(k, v.id)}
                      aria-label={`${CARE[k].label}, ${v.name ?? v.code}`}
                    />
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="care-save">
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving" : "Save and show in the calendar"}
        </button>
      </div>
    </form>
  );
}
