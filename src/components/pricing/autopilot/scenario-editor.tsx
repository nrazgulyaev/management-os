"use client";

import * as React from "react";
import { previewScenarioAction, saveScenarioAction, type ScenarioPreview } from "@/features/price-autopilot/actions";
import type { ScenarioDraft } from "@/features/price-autopilot/scenario";
import { useAct } from "./use-act";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type Conditions = ScenarioDraft["conditions"];
type Key = keyof Conditions;

/** What each condition starts with when it is added. */
const START: { [K in Key]-?: { label: string; value: NonNullable<Conditions[K]> } } = {
  ahead: { label: "Days left", value: { from: 0, to: 7 } },
  booked: { label: "How full", value: { who: "villa", from: 0, to: 40 } },
  gap: { label: "Short gap", value: 2 },
  weekdays: { label: "Days of the week", value: [5, 6] },
  dates: { label: "Dates", value: { from: "", to: "" } },
  market: { label: "Competitors", value: { side: "above", percent: 10 } },
  quiet: { label: "No new bookings", value: 14 },
};

export const BLANK: ScenarioDraft = { name: "", villaIds: null, conditions: { ahead: { from: 0, to: 7 } }, effect: { price: { percent: -10 } } };

/** An emptied field stays empty while typing; the check on save says what is missing. */
function Num({ value, onChange, label, ...rest }: { value: number; onChange: (n: number) => void; label: string; min?: number; max?: number }) {
  return <input type="number" inputMode="numeric" className="input" aria-label={label} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? NaN : Math.round(Number(e.target.value)))} {...rest} />;
}

const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function VillaChoice({ value, onChange, villas }: { value: string[] | null; onChange: (v: string[] | null) => void; villas: { id: string; name: string }[] }) {
  return (
    <div className="ap-chips" role="group" aria-label="Villas">
      <button type="button" aria-pressed={value === null} onClick={() => onChange(null)}>
        Every villa
      </button>
      {villas.map((v) => {
        const on = value?.includes(v.id) ?? false;
        return (
          <button
            key={v.id}
            type="button"
            aria-pressed={on}
            onClick={() => {
              const next = on ? value!.filter((x) => x !== v.id) : [...(value ?? []), v.id];
              onChange(next.length === 0 ? null : next);
            }}
          >
            {v.name}
          </button>
        );
      })}
    </div>
  );
}

export function ScenarioEditor({ id, initial, villas, onClose }: { id: string | null; initial: ScenarioDraft; villas: { id: string; name: string }[]; onClose: () => void }) {
  const [s, setS] = React.useState(initial);
  const [preview, setPreview] = React.useState<ScenarioPreview | null>(null);
  const { act, busy, error } = useAct();
  const c = s.conditions;
  const edit = (next: ScenarioDraft) => {
    setPreview(null);
    setS(next);
  };
  const cond = <K extends Key>(key: K, value: Conditions[K] | undefined) => {
    const conditions = { ...c, [key]: value };
    if (value === undefined) delete conditions[key];
    const effect = { ...s.effect };
    if (!conditions.gap) delete effect.fitGap;
    edit({ ...s, conditions, effect });
  };
  const price = s.effect.price;
  const kind = !price ? "none" : "market" in price ? "market" : price.percent < 0 ? "down" : "up";
  const amount = !price ? 10 : "market" in price ? price.market : Math.abs(price.percent);
  const setPrice = (k: string, n: number) => {
    const effect = { ...s.effect };
    if (k === "none") delete effect.price;
    else effect.price = k === "market" ? { market: n } : { percent: k === "down" ? -n : n };
    edit({ ...s, effect });
  };
  const missing = (Object.keys(START) as Key[]).filter((k) => c[k] === undefined);

  return (
    <form
      className="ap-edit"
      onSubmit={(e) => {
        e.preventDefault();
        act(() => saveScenarioAction({ id, scenario: s }), onClose);
      }}
    >
      <label className="name">
        <span>Name</span>
        <input className="input" value={s.name} maxLength={80} placeholder="For example, last minute" onChange={(e) => edit({ ...s, name: e.target.value })} autoFocus />
      </label>

      <fieldset>
        <legend>When all of this is true</legend>
        {c.ahead && (
          <Row onRemove={() => cond("ahead", undefined)} label="Days left">
            The night is <Num label="From, days" min={0} max={365} value={c.ahead.from} onChange={(from) => cond("ahead", { ...c.ahead!, from })} /> to{" "}
            <Num label="To, days" min={0} max={365} value={c.ahead.to} onChange={(to) => cond("ahead", { ...c.ahead!, to })} /> days away
          </Row>
        )}
        {c.booked && (
          <Row onRemove={() => cond("booked", undefined)} label="How full">
            <select className="select" aria-label="Whose bookings" value={c.booked.who} onChange={(e) => cond("booked", { ...c.booked!, who: e.target.value as "villa" | "all" })}>
              <option value="villa">The villa, a week either side</option>
              <option value="all">All villas that night</option>
            </select>{" "}
            booked <Num label="From, percent" min={0} max={100} value={c.booked.from} onChange={(from) => cond("booked", { ...c.booked!, from })} /> to{" "}
            <Num label="To, percent" min={0} max={100} value={c.booked.to} onChange={(to) => cond("booked", { ...c.booked!, to })} /> %
          </Row>
        )}
        {c.gap !== undefined && (
          <Row onRemove={() => cond("gap", undefined)} label="Short gap">
            Free gap between two stays, up to <Num label="Nights" min={1} max={14} value={c.gap} onChange={(n) => cond("gap", n)} /> nights
          </Row>
        )}
        {c.weekdays && (
          <Row onRemove={() => cond("weekdays", undefined)} label="Days of the week">
            <span className="ap-chips">
              {WEEKDAYS.map((d, i) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={c.weekdays!.includes(i + 1)}
                  onClick={() => cond("weekdays", c.weekdays!.includes(i + 1) ? c.weekdays!.filter((x) => x !== i + 1) : [...c.weekdays!, i + 1].sort())}
                >
                  {d}
                </button>
              ))}
            </span>
          </Row>
        )}
        {c.dates && (
          <Row onRemove={() => cond("dates", undefined)} label="Dates">
            Nights from <input type="date" className="input" aria-label="First night" value={c.dates.from} onChange={(e) => cond("dates", { ...c.dates!, from: e.target.value })} /> to{" "}
            <input type="date" className="input" aria-label="Last night" value={c.dates.to} onChange={(e) => cond("dates", { ...c.dates!, to: e.target.value })} />
          </Row>
        )}
        {c.market && (
          <Row onRemove={() => cond("market", undefined)} label="Competitors">
            Our price is <Num label="Percent" min={0} max={100} value={c.market.percent} onChange={(percent) => cond("market", { ...c.market!, percent })} /> % or more{" "}
            <select className="select" aria-label="Above or below" value={c.market.side} onChange={(e) => cond("market", { ...c.market!, side: e.target.value as "above" | "below" })}>
              <option value="above">above competitors</option>
              <option value="below">below competitors</option>
            </select>
          </Row>
        )}
        {c.quiet !== undefined && (
          <Row onRemove={() => cond("quiet", undefined)} label="No new bookings">
            No new booking of the villa for <Num label="Days" min={1} max={120} value={c.quiet} onChange={(n) => cond("quiet", n)} /> days
          </Row>
        )}
        {missing.length === Object.keys(START).length && <p className="case-none">No conditions: it works on every free night.</p>}
        {missing.length > 0 && (
          <p className="ap-add">
            Add
            {missing.map((k) => (
              <button key={k} type="button" onClick={() => cond(k, START[k].value as never)}>
                {START[k].label}
              </button>
            ))}
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend>Do this</legend>
        <div className="ap-row">
          <div>
            <select className="select" aria-label="What to do with the price" value={kind} onChange={(e) => setPrice(e.target.value, e.target.value === "market" ? 0 : kind === "market" ? 10 : amount)}>
              <option value="down">Lower the price by</option>
              <option value="up">Raise the price by</option>
              <option value="market">Go to the competitors&apos; middle price, plus</option>
              <option value="none">Leave the price</option>
            </select>
            {kind !== "none" && (
              <>
                {" "}
                <Num label="Percent" value={amount} onChange={(n) => setPrice(kind, n)} /> %
              </>
            )}
          </div>
        </div>
        {c.gap !== undefined && (
          <label className="ap-check">
            <input type="checkbox" checked={s.effect.fitGap === true} onChange={(e) => edit({ ...s, effect: { price: s.effect.price, ...(e.target.checked ? { fitGap: true as const } : {}) } })} />
            Shorten the minimum stay so a guest can book the gap
          </label>
        )}
      </fieldset>

      <fieldset>
        <legend>For</legend>
        <VillaChoice value={s.villaIds} onChange={(villaIds) => edit({ ...s, villaIds })} villas={villas} />
      </fieldset>

      {preview && (
        <div className="ap-preview" role="status">
          <b>{preview.nights === 0 ? "No night fits right now" : `${preview.nights} ${preview.nights === 1 ? "night" : "nights"} in ${preview.villas} ${preview.villas === 1 ? "villa" : "villas"}`}</b>
          {preview.examples.map((x) => (
            <span key={x.villa}>
              {x.villa}, {short(x.date)}: {x.currency} {Math.round(x.from / 100).toLocaleString("en-US")} to {Math.round(x.to / 100).toLocaleString("en-US")}
            </span>
          ))}
          {preview.note && <span>{preview.note}</span>}
        </div>
      )}
      {error && (
        <p className="ap-error" role="alert">
          {error}
        </p>
      )}
      <div className="ap-acts">
        <button type="submit" className="btn btn-accent" disabled={busy}>
          Save scenario
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act(() => previewScenarioAction({ ...s, name: s.name.trim() || "Untitled" }), (r) => setPreview(r.preview))}>
          Show what it would do
        </button>
        <button type="button" className="ap-link" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Row({ children, onRemove, label }: { children: React.ReactNode; onRemove: () => void; label: string }) {
  return (
    <div className="ap-row">
      <div>{children}</div>
      <button type="button" className="ap-link" onClick={onRemove} aria-label={`Remove the condition: ${label}`}>
        Remove
      </button>
    </div>
  );
}
