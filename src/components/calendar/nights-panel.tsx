"use client";

import * as React from "react";
import Link from "next/link";
import { applyNightsAction, createBlocksAction, previewNightsAction } from "@/features/calendar/actions";
import type { BoardVilla, NightChange, NightsPreview } from "@/features/calendar/board-types";
import type { UndoOffer } from "@/features/calendar/changes";
import { addDaysIso, dayMonth, daysBetween, plural, type Selection } from "./board-math";

const OFFLINE = "That did not work. Check your connection and try again.";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type PriceMode = "set" | "percent" | "clear";
type Tri = "" | "yes" | "no";
const tri = (v: Tri) => (v === "" ? undefined : v === "yes");

/**
 * Change price, minimum stay and closures of the chosen nights. The count under
 * the form is worked out by the server as one types; Save writes exactly that.
 */
export function NightsPanel({
  selection,
  villas,
  shown,
  today,
  canPrice,
  canBlock,
  canBook,
  onChangeSelection,
  onSaved,
  onStale,
  onClose,
}: {
  selection: Selection;
  /** All villas of the company. */
  villas: BoardVilla[];
  /** Villas left by the filters. */
  shown: BoardVilla[];
  today: string;
  canPrice: boolean;
  canBlock: boolean;
  canBook: boolean;
  onChangeSelection: (s: Selection) => void;
  onSaved: (undo: UndoOffer, text: string) => void;
  /** Saving was refused: what is on screen may be out of date. */
  onStale: () => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = React.useState(0);
  const [refused, setRefused] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<PriceMode>("set");
  const [amount, setAmount] = React.useState("");
  const [minStay, setMinStay] = React.useState("");
  const [closed, setClosed] = React.useState<Tri>("");
  const [noIn, setNoIn] = React.useState<Tri>("");
  const [noOut, setNoOut] = React.useState<Tri>("");
  const [weekdays, setWeekdays] = React.useState<number[]>([]);
  const [preview, setPreview] = React.useState<{ key: string; data: NightsPreview } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, startSaving] = React.useTransition();
  const [blocking, setBlocking] = React.useState(false);

  const chosen = villas.filter((v) => selection.villaIds.includes(v.id));
  const nights = daysBetween(selection.from, selection.to);
  const currencies = [...new Set(chosen.flatMap((v) => v.currency ?? []))];

  const number = Number(amount.replace(/[\s,]/g, ""));
  const badAmount = amount !== "" && !Number.isFinite(number);
  const change: NightChange = {
    ...(mode === "clear"
      ? { price: null }
      : amount !== "" && !badAmount && number !== 0
        ? { price: mode === "set" ? { set: Math.round(number * 100) } : { percent: number } }
        : {}),
    ...(minStay === "rules" ? { minStay: null } : minStay !== "" ? { minStay: Number(minStay) } : {}),
    ...(closed ? { closed: tri(closed) } : {}),
    ...(noIn ? { closedToArrival: tri(noIn) } : {}),
    ...(noOut ? { closedToDeparture: tri(noOut) } : {}),
  };
  const input = { selection: { ...selection, weekdays }, change };
  const key = JSON.stringify(input);
  const empty = Object.keys(change).length === 0;

  React.useEffect(() => {
    if (empty) {
      setPreview(null);
      setError(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      const res = await previewNightsAction(JSON.parse(key)).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (stale) return;
      if (res.ok) {
        setPreview({ key, data: res.preview });
        setError(null);
      } else {
        setPreview(null);
        setError(res.error);
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key, empty, attempt]);
  React.useEffect(() => setRefused(null), [key]);

  const ready = preview?.key === key ? preview.data : null;
  const save = () =>
    startSaving(async () => {
      if (!ready) return;
      const res = await applyNightsAction({ ...input, fingerprint: ready.fingerprint }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (res.ok) onSaved(res.undo, `Saved: ${plural(res.changed, "night")} changed.`);
      else {
        setRefused(res.error);
        setPreview(null);
        setAttempt((n) => n + 1); // count again, so that Save works again
        onStale();
      }
    });

  const from = selection.from < today ? today : selection.from;
  return (
    <section className="lc-panel" aria-label="Chosen nights">
      <header>
        <div>
          <h2>{plural(nights * chosen.length, "night")}</h2>
          <p>
            {chosen.length === 1 ? chosen[0].name : plural(chosen.length, "villa")}, {dayMonth(selection.from)}
            {nights > 1 && ` to ${dayMonth(addDaysIso(selection.to, -1))}`}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Close
        </button>
      </header>

      <div className="lc-pair">
        <label className="lc-field">
          <span>First night</span>
          <input type="date" className="input" value={selection.from} min={today} onChange={(e) => e.target.value && onChangeSelection({ ...selection, from: e.target.value, to: e.target.value < selection.to ? selection.to : addDaysIso(e.target.value, 1) })} />
        </label>
        <label className="lc-field">
          <span>Last night</span>
          <input type="date" className="input" value={addDaysIso(selection.to, -1)} min={selection.from} onChange={(e) => e.target.value >= selection.from && onChangeSelection({ ...selection, to: addDaysIso(e.target.value, 1) })} />
        </label>
      </div>
      <details className="lc-more">
        <summary>
          Villas: {chosen.length} of {villas.length}
        </summary>
        <div className="lc-links">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChangeSelection({ ...selection, villaIds: shown.map((v) => v.id) })}>
            All {shown.length} shown
          </button>
        </div>
        <ul>
          {shown.map((v) => (
            <li key={v.id}>
              <label>
                <input
                  type="checkbox"
                  checked={selection.villaIds.includes(v.id)}
                  onChange={(e) => {
                    const ids = e.target.checked ? [...selection.villaIds, v.id] : selection.villaIds.filter((id) => id !== v.id);
                    if (ids.length > 0) onChangeSelection({ ...selection, villaIds: ids });
                  }}
                />
                {v.name}
              </label>
            </li>
          ))}
        </ul>
      </details>

      {canPrice && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="lc-pair">
            <label className="lc-field">
              <span>Price per night</span>
              <select className="select" value={mode} onChange={(e) => setMode(e.target.value as PriceMode)}>
                <option value="set">Set to</option>
                <option value="percent">Change by %</option>
                <option value="clear">Back to the price rules</option>
              </select>
            </label>
            {mode !== "clear" && (
              <label className="lc-field">
                <span>{mode === "percent" ? "Percent, e.g. -10" : `Amount${currencies.length === 1 ? `, ${currencies[0]}` : ""}`}</span>
                <input
                  className="input"
                  inputMode={mode === "percent" ? "text" : "decimal"}
                  autoComplete="off"
                  autoFocus
                  value={amount}
                  aria-invalid={badAmount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="No change"
                />
              </label>
            )}
          </div>
          <div className="lc-pair">
            <label className="lc-field">
              <span>Minimum stay</span>
              <select className="select" value={minStay} onChange={(e) => setMinStay(e.target.value)}>
                <option value="">No change</option>
                {[1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 28].map((n) => (
                  <option key={n} value={n}>
                    {plural(n, "night")}
                  </option>
                ))}
                <option value="rules">By the price rules</option>
              </select>
            </label>
            <Closure label="For sale" value={closed} onChange={setClosed} yes="Closed" no="Open" />
          </div>
          <div className="lc-pair">
            <Closure label="Arrivals" value={noIn} onChange={setNoIn} yes="Closed" no="Open" />
            <Closure label="Departures" value={noOut} onChange={setNoOut} yes="Closed" no="Open" />
          </div>
          {nights > 1 && (
            <fieldset className="lc-days">
              <legend>Only on these days</legend>
              {DAYS.map((d, i) => (
                <label key={d}>
                  <input
                    type="checkbox"
                    checked={weekdays.includes(i + 1)}
                    onChange={(e) => setWeekdays(e.target.checked ? [...weekdays, i + 1].sort() : weekdays.filter((x) => x !== i + 1))}
                  />
                  <span>{d}</span>
                </label>
              ))}
            </fieldset>
          )}

          <div className="lc-result" aria-live="polite">
            {badAmount && <p className="text-danger">Type a number.</p>}
            {refused && <p className="text-danger">{refused}</p>}
            {error && <p className="text-danger">{error}</p>}
            {!empty && !ready && !error && !badAmount && <p>Counting…</p>}
            {ready && <PreviewText p={ready} />}
          </div>
          <button type="submit" className="btn btn-primary" disabled={!ready || ready.changed === 0 || saving}>
            {saving ? "Saving…" : ready && ready.changed > 0 ? `Change ${plural(ready.changed, "night")}` : "Save"}
          </button>
        </form>
      )}

      <footer>
        {canBook && chosen.length === 1 && (
          <Link className="btn btn-secondary btn-sm" href={`/dashboard/bookings/new?villa=${chosen[0].id}&checkIn=${from}&checkOut=${selection.to}`}>
            New booking
          </Link>
        )}
        {canBlock && !blocking && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setBlocking(true)}>
            Block these nights
          </button>
        )}
      </footer>
      {blocking && <BlockForm selection={{ ...selection, from }} villas={chosen.length} onSaved={onSaved} onCancel={() => setBlocking(false)} />}
      {!canPrice && !canBlock && !canBook && <p>Your role can look at the calendar but not change it.</p>}
    </section>
  );
}

function Closure({ label, value, onChange, yes, no }: { label: string; value: Tri; onChange: (v: Tri) => void; yes: string; no: string }) {
  return (
    <label className="lc-field">
      <span>{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value as Tri)}>
        <option value="">No change</option>
        <option value="yes">{yes}</option>
        <option value="no">{no}</option>
      </select>
    </label>
  );
}

function PreviewText({ p }: { p: NightsPreview }) {
  if (p.changed === 0) return <p>Nothing changes: these nights are already like this.</p>;
  return (
    <>
      <p>
        <strong>
          {plural(p.changed, "night")} in {plural(p.rows.length, "villa")} will change.
        </strong>
        {p.taken > 0 && ` ${p.taken} of them ${p.taken === 1 ? "is" : "are"} already taken: the change counts if they become free.`}
        {p.sentToPlatforms > 0 && ` Connected platforms of ${plural(p.sentToPlatforms, "villa")} get it too.`}
      </p>
      {p.rows.some((r) => r.after) && (
        <ul>
          {p.rows.slice(0, 4).map((r) => (
            <li key={r.villaId}>
              {r.name}: {r.before} → {r.after}
            </li>
          ))}
          {p.rows.length > 4 && <li>and {p.rows.length - 4} more</li>}
        </ul>
      )}
      {p.warnings.map((w) => (
        <p key={w} className="lc-warn">
          {w}
        </p>
      ))}
    </>
  );
}

function BlockForm({ selection, villas, onSaved, onCancel }: { selection: Selection; villas: number; onSaved: (undo: UndoOffer, text: string) => void; onCancel: () => void }) {
  const [type, setType] = React.useState("maintenance_block");
  const [title, setTitle] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, start] = React.useTransition();
  return (
    <form
      className="lc-block"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await createBlocksAction({ ...selection, blockType: type, title }).catch(() => ({ ok: false as const, error: OFFLINE }));
          if (res.ok) onSaved(res.undo, "Nights blocked.");
          else setError(res.error);
        });
      }}
    >
      <label className="lc-field">
        <span>Why</span>
        <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="maintenance_block">Maintenance</option>
          <option value="deep_cleaning">Deep cleaning</option>
          <option value="inspection">Inspection</option>
          <option value="out_of_order">Out of order</option>
          <option value="internal_hold">Reserved by the team</option>
        </select>
      </label>
      <label className="lc-field">
        <span>Note for the team</span>
        <input className="input" required minLength={2} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Pool repair" />
      </label>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="lc-links">
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
          {saving ? "Saving…" : `Block ${plural(villas, "villa")}`}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
