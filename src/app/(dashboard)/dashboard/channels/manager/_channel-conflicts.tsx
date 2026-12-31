"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { resolveChannelConflictAction } from "@/features/channels/delivery-actions";
import type { ChannelConflict, ConflictSide } from "@/features/channels/delivery-queries";
import { shortDay } from "../_format";
import { Confirmed } from "../_send-controls";

const nights = (from: string, to: string) => `${shortDay(from)} to ${shortDay(to)}`;
const where = (s: ConflictSide) => (s.platform ? `booked on ${s.platform}` : "booked directly");

export function ChannelConflicts({ conflicts, canWrite, canCancel }: { conflicts: ChannelConflict[]; canWrite: boolean; canCancel: boolean }) {
  return (
    <ul className="ch-list">
      {conflicts.map((c) => (
        <ConflictCard key={c.id} c={c} canWrite={canWrite} canCancel={canCancel} />
      ))}
    </ul>
  );
}

function ConflictCard({ c, canWrite, canCancel }: { c: ChannelConflict; canWrite: boolean; canCancel: boolean }) {
  const theirs = nights(c.checkIn, c.checkOut);
  const run = (decision: "keep_ours" | "take_theirs", done: string) => async () => {
    const r = await resolveChannelConflictAction({ reservationId: c.id, decision });
    return r.ok ? { ok: true, text: done } : { ok: false, text: r.error };
  };
  return (
    <li id={`conflict-${c.id}`} className="card card-pad ch-villa is-stopped scroll-mt-20">
      <div className="ch-row">
        <AlertTriangle aria-hidden className="w-5 h-5 text-danger" />
        <strong className="ch-label">{c.villaName}: two bookings for the same nights</strong>
      </div>
      <div className="ch-compare">
        <div>
          <h3 className="field-label">{c.own ? `Changed on ${c.platform}` : `New from ${c.platform}, not in the calendar`}</h3>
          <dl className="ch-counts">
            <dt>Guest</dt>
            <dd>{c.guest}</dd>
            <dt>Nights</dt>
            <dd>{theirs}</dd>
            <dt>Number</dt>
            <dd>{c.number}</dd>
            {c.own && (
              <>
                <dt>Here now</dt>
                <dd>{nights(c.own.checkIn, c.own.checkOut)}</dd>
              </>
            )}
          </dl>
        </div>
        <div>
          <h3 className="field-label">Already in the calendar</h3>
          {c.against ? (
            <dl className="ch-counts">
              <dt>Guest</dt>
              <dd>{c.against.guest}</dd>
              <dt>Nights</dt>
              <dd>{nights(c.against.checkIn, c.against.checkOut)}</dd>
              <dt>Booking</dt>
              <dd>
                {c.against.code}, {where(c.against)}
              </dd>
            </dl>
          ) : (
            c.isType ? (
            <p className="text-[13px] text-ink-2">
              No villa of this type is free for all these nights, even after moving bookings that may change villa. <Link href="/dashboard/bookings/calendar" className="underline">Open the calendar</Link> and free one.
            </p>
            ) : (
            <p className="text-[13px] text-ink-2">
              No booking: a block, hold or owner stay has these nights. <Link href="/dashboard/bookings/calendar" className="underline">Open the calendar</Link>
            </p>
            )
          )}
        </div>
      </div>
      <p className="ch-sub">
        Until you decide, these nights stay closed on all connected platforms. Neither choice sends a message or a refund to anyone.
      </p>
      {canWrite ? (
        <div className="ch-row">
          <Confirmed
            label={c.own ? "Keep the old dates" : "Keep what is in the calendar"}
            className="btn btn-primary btn-sm"
            title={`Keep the calendar and set the ${c.platform} ${c.own ? "change" : "booking"} aside?`}
            body={
              c.own
                ? `This does NOT change anything on ${c.platform}. ${c.platform} now has booking ${c.number} for ${theirs}; here it stays ${nights(c.own.checkIn, c.own.checkOut)}. Put it right in your ${c.platform} account and tell the guest. Nights of the new dates that are free here open for sale again at once.`
                : `This does NOT cancel the guest on ${c.platform}. Cancel booking ${c.number} (${c.guest}, ${theirs}) in your ${c.platform} account yourself, and do it first: its nights that are free here open for sale again at once.`
            }
            confirmLabel="Keep the calendar"
            destructive
            run={run("keep_ours", `Set aside here. Now cancel or correct ${c.number} in your ${c.platform} account.`)}
          />
          {canCancel && (
            <Confirmed
              label={`Take the ${c.platform} ${c.own ? "change" : "booking"}`}
              className="btn btn-secondary btn-sm"
              title={c.against ? `Cancel ${c.against.code} and take the ${c.platform} booking?` : `Take the ${c.platform} booking?`}
              body={
                c.against
                  ? `${c.against.code} (${c.against.guest}, ${nights(c.against.checkIn, c.against.checkOut)}) is cancelled here, and ${c.guest} is put in the calendar. ${c.against.guest} is not told and gets no refund from this button: do both yourself.${c.against.platform ? ` It was booked on ${c.against.platform}: cancel it in your ${c.against.platform} account too.` : ""}`
                  : `${c.guest} is put in the calendar if ${c.isType ? "a villa of the type is" : "the nights are"} free by now. ${c.isType ? "Free one first." : "Remove the block, hold or owner stay first."}`
              }
              confirmLabel={c.against ? "Cancel ours, take this one" : "Take it"}
              destructive
              run={run("take_theirs", "Done. The calendar now has the platform booking.")}
            />
          )}
        </div>
      ) : (
        <p className="ch-sub">Only people who may change channels can decide this.</p>
      )}
    </li>
  );
}
