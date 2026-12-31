"use client";

import * as React from "react";
import Link from "next/link";
import { letSystemChooseVillaAction, removeBlockAction } from "@/features/calendar/actions";
import type { BoardStay, BoardVilla } from "@/features/calendar/board-types";
import type { UndoOffer } from "@/features/calendar/changes";
import { CONFLICT_HREF } from "@/features/availability/calendar";
import { dayMonth, daysBetween, plural } from "./board-math";

const STATUS: Record<string, string> = {
  inquiry: "Inquiry",
  tentative: "Not confirmed",
  confirmed: "Confirmed",
  checked_in: "Guest is in the villa",
  checked_out: "Guest has left",
};

export type MoveTarget = { villaId: string; checkIn: string; checkOut: string };

/** What takes these nights, and what can be done about it without dragging. */
export function StayPanel({
  stay,
  villas,
  today,
  canMove,
  canBlock,
  onMove,
  onSaved,
  onChanged,
  onClose,
}: {
  stay: BoardStay;
  villas: BoardVilla[];
  today: string;
  canMove: boolean;
  canBlock: boolean;
  onMove: (to: MoveTarget) => void;
  onSaved: (undo: UndoOffer, text: string) => void;
  /** Something changed that needs no undo. */
  onChanged: (text: string) => void;
  onClose: () => void;
}) {
  const [to, setTo] = React.useState<MoveTarget>({ villaId: stay.villaId, checkIn: stay.from, checkOut: stay.to });
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => heading.current?.focus(), []);
  const villa = villas.find((v) => v.id === stay.villaId);
  const same = to.villaId === stay.villaId && to.checkIn === stay.from && to.checkOut === stay.to;
  const link =
    stay.kind === "booking" ? { href: `/dashboard/bookings/${stay.id}`, text: "Open booking" }
    : stay.kind === "conflict" ? { href: CONFLICT_HREF, text: "Decide which booking stays" }
    : stay.kind === "hold" ? { href: `/dashboard/direct-bookings/${stay.id}`, text: "Open hold" }
    : stay.kind === "owner_stay" ? { href: "/dashboard/owner-stays", text: "Owner stays" }
    : null;

  return (
    <section className="lc-panel" aria-label={stay.label}>
      <header>
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {stay.label}
          </h2>
          <p>
            {villa?.name}, {dayMonth(stay.from)} to {dayMonth(stay.to)}, {plural(daysBetween(stay.from, stay.to), "night")}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
          Close
        </button>
      </header>
      {stay.kind === "booking" && (
        <p>
          {STATUS[stay.status] ?? stay.status}
          {stay.channelName ? `, ${stay.channelName}` : ""}
          {stay.code ? `, ${stay.code}` : ""}
        </p>
      )}
      {stay.type && (
        <p>
          Sold as {stay.type.name}.{" "}
          {stay.status === "checked_in" || stay.status === "checked_out"
            ? ""
            : stay.type.pinned
              ? "The villa was chosen by a person and stays."
              : "The system chose the villa and may change it while the arrival is some days away."}
        </p>
      )}
      {link && (
        <Link className="btn btn-secondary btn-sm" href={link.href}>
          {link.text}
        </Link>
      )}

      {stay.kind === "booking" && stay.locked && <p className="lc-warn">{stay.locked}</p>}
      {stay.kind === "booking" && canMove && !stay.locked && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onMove(to);
          }}
        >
          <h3>{stay.onlyVilla ? "Change villa" : "Change villa or dates"}</h3>
          {stay.onlyVilla && <p>The dates belong to {stay.channelName ?? "the platform"}. You can choose another villa of the same type.</p>}
          {stay.onlyCheckout && <p>The guest is already in the villa, so only the check-out can change.</p>}
          <label className="lc-field">
            <span>Villa</span>
            <select className="select" value={to.villaId} disabled={stay.onlyCheckout} onChange={(e) => setTo({ ...to, villaId: e.target.value })}>
              {villas.filter((v) => !stay.onlyVilla || v.id === stay.villaId || stay.type?.villaIds.includes(v.id)).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          {!stay.onlyVilla && <div className="lc-pair">
            <label className="lc-field">
              <span>Check-in</span>
              <input type="date" className="input" required value={to.checkIn} disabled={stay.onlyCheckout} onChange={(e) => setTo({ ...to, checkIn: e.target.value })} />
            </label>
            <label className="lc-field">
              <span>Check-out</span>
              <input type="date" className="input" required min={today} value={to.checkOut} onChange={(e) => setTo({ ...to, checkOut: e.target.value })} />
            </label>
          </div>}
          <button type="submit" className="btn btn-primary" disabled={same || !to.checkIn || !to.checkOut}>
            {stay.onlyVilla ? "Check the villa" : "Check and see the price"}
          </button>
        </form>
      )}
      {stay.type?.pinned && canMove && !stay.locked && !stay.onlyCheckout && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const res = await letSystemChooseVillaAction({ bookingId: stay.id }).catch(() => ({ ok: false as const, error: "That did not work. Check your connection and try again." }));
              if (res.ok) onChanged(`${stay.label}: the system chooses the villa again.`);
              else setError(res.error);
            })
          }
        >
          Let the system choose the villa
        </button>
      )}

      {stay.kind === "block" && !stay.removable && <p>These nights were closed by another part of the system, for example a calendar link of a platform or a relocated owner stay. Change them there.</p>}
      {stay.kind === "block" && stay.removable && canBlock && (
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const res = await removeBlockAction({ blockId: stay.id }).catch(() => ({ ok: false as const, error: "That did not work. Check your connection and try again." }));
              if (res.ok) onSaved(res.undo, "Block removed: the nights are for sale again.");
              else setError(res.error);
            })
          }
        >
          {busy ? "Removing…" : "Remove block"}
        </button>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
