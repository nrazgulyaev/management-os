"use client";

import * as React from "react";
import { addCompetitorAction, removeCompetitorAction, typeCompetitorRatesAction } from "@/features/price-autopilot/actions";
import type { AutopilotPage } from "@/features/price-autopilot/view";
import { WorkCard } from "@/components/dashboard/work-page";
import { VillaChoice } from "./scenario-editor";
import { useAct } from "./use-act";

type Competitor = AutopilotPage["competitors"][number];
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Makassar" });

export function Competitors({ list, villas, currency, reads, canEdit, today }: { list: Competitor[]; villas: { id: string; name: string }[]; currency: string; reads: boolean; canEdit: boolean; today: string }) {
  const [open, setOpen] = React.useState<string | "new" | null>(null);
  const [warning, setWarning] = React.useState<string | null>(null);
  const { act, busy, error } = useAct();
  const top = Math.max(1, ...list.filter((c) => c.currency === currency).map((c) => c.averageValue));
  return (
    <WorkCard
      id="competitors"
      title="Competitors"
      count={list.length}
      aside={
        canEdit && open !== "new" ? (
          <button type="button" className="ap-link" onClick={() => setOpen("new")}>
            Add a villa
          </button>
        ) : undefined
      }
    >
      {open === "new" && (
        <NewCompetitor
          villas={villas}
          busy={busy}
          onCancel={() => setOpen(null)}
          onSave={(c) =>
            act(
              () => addCompetitorAction(c),
              (r) => {
                setWarning(r.warning);
                setOpen(null);
              },
            )
          }
        />
      )}
      {(error ?? warning) && (
        <p className="ap-error" role="alert">
          {error ?? warning}
        </p>
      )}
      {list.length === 0 && open !== "new" && <p className="case-text">Add the villas your guests choose between. The middle of their prices, night by night, then steers the scenarios that look at competitors.</p>}
      <ul className="ap-rivals">
        {list.map((c) => (
          <li key={c.id}>
            <div className="who">
              <b>
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer">
                    {c.name}
                  </a>
                ) : (
                  c.name
                )}
              </b>
              <small>
                {c.bedrooms !== null && `${c.bedrooms} ${c.bedrooms === 1 ? "bedroom" : "bedrooms"}, `}
                {c.error ?? (c.nights === 0 ? "no prices yet" : `${c.nights} nights, ${day(c.seen!)}`)}
              </small>
            </div>
            <i aria-hidden>{c.currency === currency && <u style={{ width: `${Math.round((c.averageValue / top) * 100)}%` }} />}</i>
            <span className="avg">{c.average ?? "–"}</span>
            {canEdit && (
              <div className="acts">
                <button type="button" className="ap-link" onClick={() => setOpen(open === c.id ? null : c.id)}>
                  Enter prices
                </button>
                <button type="button" className="ap-link" disabled={busy} onClick={() => act(() => removeCompetitorAction({ id: c.id }))}>
                  Remove
                </button>
              </div>
            )}
            {open === c.id && <Rates currency={currency} today={today} busy={busy} onCancel={() => setOpen(null)} onSave={(r) => act(() => typeCompetitorRatesAction({ id: c.id, ...r }), () => setOpen(null))} />}
          </li>
        ))}
      </ul>
      {!reads && <p className="case-none">Prices are entered by hand for now. With a key of a price data service, Airbnb listings are read by themselves once a day.</p>}
    </WorkCard>
  );
}

function NewCompetitor({ villas, busy, onSave, onCancel }: { villas: { id: string; name: string }[]; busy: boolean; onCancel: () => void; onSave: (c: { name: string; link: string; bedrooms: number | null; villaIds: string[] | null }) => void }) {
  const [name, setName] = React.useState("");
  const [link, setLink] = React.useState("");
  const [beds, setBeds] = React.useState("");
  const [villaIds, setVillaIds] = React.useState<string[] | null>(null);
  return (
    <form
      className="ap-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ name, link: link.trim(), bedrooms: beds === "" ? null : Number(beds), villaIds });
      }}
    >
      <div className="trio">
        <label>
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label>
          <span>Link to the listing</span>
          <input className="input" value={link} placeholder="https://www.airbnb.com/rooms/…" onChange={(e) => setLink(e.target.value)} />
        </label>
        <label>
          <span>Bedrooms</span>
          <input className="input" type="number" min={0} max={50} value={beds} onChange={(e) => setBeds(e.target.value)} />
        </label>
      </div>
      <fieldset>
        <legend>Competes with</legend>
        <VillaChoice value={villaIds} onChange={setVillaIds} villas={villas} />
      </fieldset>
      <div className="ap-acts">
        <button type="submit" className="btn btn-accent" disabled={busy}>
          Add
        </button>
        <button type="button" className="ap-link" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Rates({ currency, today, busy, onSave, onCancel }: { currency: string; today: string; busy: boolean; onCancel: () => void; onSave: (r: { from: string; to: string; price: number; currency: string }) => void }) {
  const [from, setFrom] = React.useState(today);
  const [to, setTo] = React.useState("");
  const [price, setPrice] = React.useState("");
  return (
    <form
      className="ap-rates"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ from, to, price: Number(price), currency });
      }}
    >
      <label>
        <span>First night</span>
        <input className="input" type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label>
        <span>Last night</span>
        <input className="input" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
      <label>
        <span>Price a night, {currency}</span>
        <input className="input" type="number" min={1} step="any" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-accent" disabled={busy}>
        Save
      </button>
      <button type="button" className="ap-link" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
