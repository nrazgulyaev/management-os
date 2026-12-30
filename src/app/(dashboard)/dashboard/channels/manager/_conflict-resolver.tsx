"use client";

import { ChannelName } from "@/components/channels/channel-mark";
import { StateDot } from "@/components/dashboard/work-page";
import { humanize } from "@/lib/display";
import { stayDay } from "@/lib/stay-dates";
import { useState, useTransition } from "react";
import { formatMoneyMinor } from "@/lib/money";
import { resolveDoubleBookingAction } from "@/features/channels/manager-actions";
import type { DoubleBookingConflict } from "@/features/channels/manager";

export function ConflictResolver({ conflicts }: { conflicts: DoubleBookingConflict[] }) {
  const [pending, startTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [resolved, setResolved] = useState<Set<string>>(new Set());
  const [errorByKey, setErrorByKey] = useState<Record<string, string>>({});

  function resolve(conflict: DoubleBookingConflict, winnerId: string, loserId: string) {
    setBusyKey(conflict.conflictKey);
    const fd = new FormData();
    fd.set("winnerBookingId", winnerId);
    fd.set("loserBookingId", loserId);
    startTransition(async () => {
      const res = await resolveDoubleBookingAction(null, fd);
      setBusyKey(null);
      if (res.ok) {
        setResolved((prev) => new Set(prev).add(conflict.conflictKey));
      } else {
        setErrorByKey((prev) => ({
          ...prev,
          [conflict.conflictKey]: res.error ?? "Failed to resolve.",
        }));
      }
    });
  }

  if (conflicts.length === 0) return <p className="case-none">No two bookings overlap.</p>;

  return (
    <div className="clashes">
      {conflicts.map((c) => {
        const done = resolved.has(c.conflictKey);
        const busy = pending && busyKey === c.conflictKey;
        return (
          <article key={c.conflictKey}>
            <header>
              <div>
                <b>{c.villaName}</b>
                <small>
                  {c.unitCode}, {c.overlapNights} {c.overlapNights === 1 ? "night" : "nights"} booked twice, {stayDay(c.overlapStart)}
                  {c.overlapNights > 1 ? ` to ${stayDay(c.overlapEnd)}` : ""}
                </small>
              </div>
              <StateDot tone={done ? "ok" : "danger"}>{done ? "Settled" : "Choose one"}</StateDot>
            </header>
            <div className="sides">
              {c.bookings.map((b) => (
                <div key={b.bookingId}>
                  <ChannelName name={b.channelName} />
                  <b>{formatMoneyMinor(BigInt(b.grossAmountMinor), b.currency)}</b>
                  <small>
                    {stayDay(b.checkIn)} to {stayDay(b.checkOut)}, {b.bookingCode}, {humanize(b.status).toLowerCase()}
                  </small>
                  {!done && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() => resolve(c, b.bookingId, c.bookings.find((x) => x.bookingId !== b.bookingId)!.bookingId)}
                    >
                      {busy ? "Saving…" : "Keep this one"}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <p className="case-none">
              {done
                ? "The other booking is cancelled here and its own nights are free again. Now cancel it on the channel and tell the guest."
                : "The other booking will be cancelled here. You still cancel it on the channel and tell the guest yourself."}
            </p>
            {errorByKey[c.conflictKey] && (
              <p className="text-danger" role="alert">
                {errorByKey[c.conflictKey]}
              </p>
            )}
          </article>
        );
      })}
    </div>
  );
}
