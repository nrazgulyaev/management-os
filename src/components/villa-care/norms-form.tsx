"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { saveWorkNormsAction, type NormsInput } from "@/features/villa-care/actions";
import type { StaffRow } from "@/features/operations/team-week";
import { minutesOf } from "@/features/operations/workday-pure";

type Norms = NormsInput["norms"];
type NumberKey = { [K in keyof Norms]: Norms[K] extends number ? K : never }[keyof Norms];

const SIZES = ["1 bedroom", "2 bedrooms", "3 bedrooms", "4 or more"];
const DAYS: [number, string, string][] = [
  [1, "Mo", "Monday"],
  [2, "Tu", "Tuesday"],
  [3, "We", "Wednesday"],
  [4, "Th", "Thursday"],
  [5, "Fr", "Friday"],
  [6, "Sa", "Saturday"],
  [0, "Su", "Sunday"],
];
const STAY = [
  [0, "Only when somebody asks"],
  [1, "Every day"],
  [2, "Every 2 days"],
  [3, "Every 3 days"],
  [4, "Every 4 days"],
  [7, "Every week"],
] as const;

/** How much one person does in a day, and who rests when. */
export function NormsForm({ initial, staff }: { initial: Norms; staff: StaffRow[] }) {
  const router = useRouter();
  const [n, setN] = React.useState(initial);
  const [people, setPeople] = React.useState(() => staff.map((s) => ({ id: s.id, ...s.off })));
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();
  const set = (patch: Partial<Norms>) => setN((now) => ({ ...now, ...patch }));
  const person = (id: string, patch: Partial<(typeof people)[number]>) => setPeople((all) => all.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const work = minutesOf(n.closes || "0:0") - minutesOf(n.opens || "0:0") - n.breakMinutes;

  const num = (key: NumberKey, label: string, unit: string, min: number, max: number, step = 1) => (
    <label>
      <span>{label}</span>
      <span className="unit">
        <input type="number" required min={min} max={max} step={step} value={Number.isNaN(n[key]) ? "" : n[key]} onChange={(e) => set({ [key]: e.target.valueAsNumber })} />
        {unit}
      </span>
    </label>
  );
  const rhythm = (key: "stayEveryDays" | "ownerStayEveryDays", label: string) => (
    <label className="norm-stay">
      <span>{label}</span>
      <select value={n[key] ?? 0} onChange={(e) => set({ [key]: Number(e.target.value) || null })}>
        {STAY.map(([d, name]) => (
          <option key={d} value={d}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  const lengths = (key: "checkoutMinutes" | "stayMinutes", label: string) => (
    <tr>
      <th scope="row">{label}</th>
      {SIZES.map((size, i) => (
        <td key={size}>
          <input
            type="number"
            required
            min={15}
            max={480}
            step={5}
            aria-label={`${label}, ${size}, minutes`}
            value={Number.isNaN(n[key][i]!) ? "" : n[key][i]}
            onChange={(e) => set({ [key]: n[key].map((m, k) => (k === i ? e.target.valueAsNumber : m)) })}
          />
        </td>
      ))}
    </tr>
  );

  return (
    <form
      className="care-form norms"
      onSubmit={(e) => {
        e.preventDefault();
        setSaid(null);
        start(async () => {
          const res = await saveWorkNormsAction({ norms: n, people }).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
          setSaid(res.ok ? { ok: true, text: "Saved. New work follows these norms." } : { ok: false, text: res.error });
          if (res.ok) router.refresh();
        });
      }}
    >
      <div className="care-rules">
        <fieldset>
          <legend>At most in one day</legend>
          {num("cleaningsPerDay", "Villas for one cleaner", "a day", 1, 20)}
          {num("poolPerDay", "Pools for one person", "a day", 1, 20)}
          {num("gardenPerDay", "Gardens for one person", "a day", 1, 20)}
          {num("acPerDay", "Villas for the AC team", "a day", 1, 20)}
        </fieldset>
        <fieldset>
          <legend>Working day</legend>
          <div className="pair">
            <label>
              <span>From</span>
              <input type="time" required value={n.opens} onChange={(e) => set({ opens: e.target.value })} />
            </label>
            <label>
              <span>To</span>
              <input type="time" required value={n.closes} onChange={(e) => set({ closes: e.target.value })} />
            </label>
          </div>
          {num("breakMinutes", "Break", "min", 0, 180, 5)}
          <p>{work > 0 ? `${Math.round(work / 6) / 10} hours of work for each person.` : "The day has no working hours yet."}</p>
        </fieldset>
        <fieldset>
          <legend>Way between villas</legend>
          {num("walkMinutes", "Inside one complex", "min", 0, 120, 5)}
          {num("driveMinutes", "To the other complex", "min", 0, 180, 5)}
          <p>Counted as working time.</p>
        </fieldset>
      </div>

      <section>
        <h3>Minutes for one cleaning</h3>
        <div className="tw-scroll">
          <table className="norm-len">
            <thead>
              <tr>
                <td />
                {SIZES.map((s) => (
                  <th key={s} scope="col">
                    {s}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lengths("checkoutMinutes", "After the guest has left")}
              {lengths("stayMinutes", "While guests stay")}
            </tbody>
          </table>
        </div>
        <div className="norm-stays">
          {rhythm("stayEveryDays", "Clean while guests stay")}
          {rhythm("ownerStayEveryDays", "Clean while the owner stays")}
        </div>
        <p>Guests and owners see the next cleaning in their cabinet. They choose the hour there or say that they do not need it.</p>
        <p>Once a villa has three finished cleanings, its own usual time is used instead of the norm.</p>
      </section>

      {staff.length > 0 && (
        <section>
          <h3>Days off</h3>
          <ul className="norm-people">
            {staff.map((s) => {
              const p = people.find((x) => x.id === s.id)!;
              return (
                <li key={s.id}>
                  <div className="who">
                    <b>{s.name}</b>
                    <small>{s.role === "keeper" ? "Pools and gardens" : "Cleaning"}</small>
                  </div>
                  <div className="week" role="group" aria-label={`Weekly days off, ${s.name}`}>
                    {DAYS.map(([d, short, long]) => (
                      <button key={d} type="button" aria-pressed={p.weekdays.includes(d)} aria-label={long} onClick={() => person(s.id, { weekdays: p.weekdays.includes(d) ? p.weekdays.filter((x) => x !== d) : [...p.weekdays, d] })}>
                        {short}
                      </button>
                    ))}
                  </div>
                  <div className="away">
                    <label>
                      <span>Away from</span>
                      <input type="date" value={p.awayFrom ?? ""} onChange={(e) => person(s.id, { awayFrom: e.target.value || null })} />
                    </label>
                    <label>
                      <span>to</span>
                      <input type="date" min={p.awayFrom ?? undefined} value={p.awayTo ?? ""} onChange={(e) => person(s.id, { awayTo: e.target.value || null })} />
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="care-save">
        {said && (
          <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-ok" : "text-danger"}>
            {said.text}
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving" : "Save"}
        </button>
      </div>
    </form>
  );
}
