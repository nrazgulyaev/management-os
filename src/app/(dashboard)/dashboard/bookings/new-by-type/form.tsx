"use client";

import * as React from "react";
import { WorkCard } from "@/components/dashboard/work-page";
import { Row } from "@/components/finance/finance-form";
import { createBookingByTypeAction, getAvailableVillaTypesAction } from "@/features/bookings/by-type-actions";
import type { AvailableVillaType } from "@/features/bookings/type-availability";

/** The kinds of villa appear as soon as both dates are chosen. */
export function NewByTypeForm({ channels }: { channels: { id: string; label: string }[] }) {
  const [state, action, pending] = React.useActionState(createBookingByTypeAction, null);
  const [checkIn, setCheckIn] = React.useState("");
  const [checkOut, setCheckOut] = React.useState("");
  const [types, setTypes] = React.useState<AvailableVillaType[] | null>(null);
  const [chosen, setChosen] = React.useState("");
  const [lost, setLost] = React.useState(false);
  const wrongOrder = Boolean(checkIn && checkOut && checkOut <= checkIn);

  React.useEffect(() => {
    setTypes(null);
    setChosen("");
    setLost(false);
    if (!checkIn || !checkOut || checkOut <= checkIn) return;
    let current = true;
    getAvailableVillaTypesAction(checkIn, checkOut).then(
      (t) => current && setTypes(t),
      () => current && setLost(true),
    );
    return () => {
      current = false;
    };
  }, [checkIn, checkOut]);

  const free = (types ?? []).filter((t) => t.freeVillaIds.length > 0 || t.fitsAfterMoves);
  const full = (types ?? []).filter((t) => t.freeVillaIds.length === 0 && !t.fitsAfterMoves);

  return (
    <form action={action} className="sheet-form">
      <input type="hidden" name="assetTypeId" value={chosen} />
      <WorkCard title="Dates and villa">
        <div className="sheet-row">
          <Row label="Arrives">
            <input type="date" name="checkIn" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          </Row>
          <Row label="Leaves">
            <input type="date" name="checkOut" required min={checkIn || undefined} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          </Row>
        </div>
        {!checkIn || !checkOut ? (
          <p className="case-none">Choose both dates to see which villas are free.</p>
        ) : wrongOrder ? (
          <p className="case-none">The guest has to leave after the day of arrival.</p>
        ) : lost ? (
          <p className="case-none" role="alert">
            The free villas did not load. Change a date or reload the page.
          </p>
        ) : types === null ? (
          <p className="case-none">Looking for free villas…</p>
        ) : free.length === 0 ? (
          <p className="case-none">{types.length === 0 ? "No villa is in a pool or has a kind yet. Set it on the villa page." : "Nothing is free on these dates. Try other dates."}</p>
        ) : (
          <fieldset className="pick-one">
            <legend>Pool or kind of villa</legend>
            {free.map((t) => (
              <label key={t.assetTypeId}>
                <input type="radio" name="_type" checked={chosen === t.assetTypeId} onChange={() => setChosen(t.assetTypeId)} />
                <span>
                  <b>{t.typeName}</b>
                  <small>
                    {t.fitsAfterMoves ? "Fits after moving another booking to another villa of the pool" : `${t.freeVillaIds.length} of ${t.totalVillas} free`}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {full.length > 0 && free.length > 0 && <p className="case-none">Taken on these dates: {full.map((t) => t.typeName).join(", ")}.</p>}
      </WorkCard>
      {chosen && (
        <WorkCard title="Guest and price">
          <div className="sheet-row">
            <Row label="Guest name">
              <input name="guestName" placeholder="Who books" />
            </Row>
            <Row label="Adults">
              <input name="adults" type="number" min={0} defaultValue={2} />
            </Row>
            <Row label="Children">
              <input name="children" type="number" min={0} defaultValue={0} />
            </Row>
          </div>
          <div className="sheet-row">
            <Row label="Price of the stay">
              <input name="grossAmount" type="number" min={0} step="0.01" defaultValue={0} />
            </Row>
            <Row label="Currency">
              <input name="currency" defaultValue="USD" maxLength={3} />
            </Row>
            <Row label="Booked through">
              <select name="channelId" defaultValue="">
                <option value="">Directly with us</option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Row>
          </div>
        </WorkCard>
      )}
      {state && !state.ok && (
        <p role="alert" className="fin-problem">
          {state.error}
        </p>
      )}
      <div className="sheet-foot">
        <button type="submit" className="btn btn-primary" disabled={pending || !chosen}>
          {pending ? "Saving…" : "Create the booking"}
        </button>
      </div>
    </form>
  );
}
