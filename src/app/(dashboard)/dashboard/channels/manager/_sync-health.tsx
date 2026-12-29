"use client";

import { ChannelMark } from "@/components/channels/channel-mark";
import { StateDot } from "@/components/dashboard/work-page";
import { stayDay } from "@/lib/stay-dates";
import { useState, useTransition } from "react";
import { retryConnectionSyncAction } from "@/features/channels/manager-actions";
import type { ConnectionSyncHealth } from "@/features/channels/manager";

const CHANNEL_LABELS: Record<string, string> = {
  booking_com: "Booking.com",
  airbnb: "Airbnb",
  trip_com: "Trip.com",
  agoda: "Agoda",
  expedia: "Expedia",
  vrbo: "Vrbo",
  hotels_com: "Hotels.com",
  direct: "Direct",
};

const healthTone: Record<ConnectionSyncHealth["health"], "ok" | "warn" | "danger"> = {
  ok: "ok",
  warn: "warn",
  down: "danger",
};

const healthLabel: Record<ConnectionSyncHealth["health"], string> = {
  ok: "Works",
  warn: "Some errors",
  down: "Stopped",
};

/** "29 Dec, 14:05" in Bali time (UTC+8). */
function fmtTime(iso: string): string {
  const bali = new Date(Date.parse(iso) + 8 * 3600_000).toISOString();
  return `${stayDay(bali.slice(0, 10))}, ${bali.slice(11, 16)}`;
}

export function SyncHealth({ rows }: { rows: ConnectionSyncHealth[] }) {
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msgById, setMsgById] = useState<Record<string, { ok: boolean; text: string }>>({});

  function retry(connectionId: string) {
    setBusyId(connectionId);
    const fd = new FormData();
    fd.set("connectionId", connectionId);
    fd.set("syncType", "inventory_push");
    startTransition(async () => {
      const res = await retryConnectionSyncAction(null, fd);
      setBusyId(null);
      setMsgById((prev) => ({
        ...prev,
        [connectionId]: {
          ok: res.ok,
          text: res.ok ? res.message ?? "Done" : res.error,
        },
      }));
    });
  }

  return (
    <ul className="stays links-list">
      {rows.map((r) => {
        const msg = msgById[r.connectionId];
        const fresh = r.health === "ok" && !r.lastInventorySyncAt && !r.lastReservationSyncAt;
        const name = CHANNEL_LABELS[r.channel] ?? r.channel;
        const failed = r.lastInventorySyncError ?? r.lastReservationSyncError;
        return (
          <li key={r.connectionId}>
            <span className="app" aria-hidden>
              <ChannelMark channel={r.channel} name={name} />
            </span>
            <div className="who">
              <b>{r.villaName ?? "Villa not set"}</b>
              <small>{name}</small>
            </div>
            <div className="when">
              <b>{r.lastInventorySyncAt ? `Sent ${fmtTime(r.lastInventorySyncAt)}` : "Nothing sent yet"}</b>
              <small>{r.lastReservationSyncAt ? `bookings read ${fmtTime(r.lastReservationSyncAt)}` : "bookings not read yet"}</small>
              {failed && <small className="text-danger">{failed}</small>}
              {msg && (
                <small role="status" className={msg.ok ? "text-ok" : "text-danger"}>
                  {msg.text}
                </small>
              )}
            </div>
            <div className="quiet-acts">
              <StateDot tone={fresh ? "quiet" : healthTone[r.health]}>
                {fresh ? "New" : healthLabel[r.health]}
                {r.recentFailures > 0 ? `, ${r.recentFailures} in 7 days` : ""}
              </StateDot>
              <button type="button" className="btn btn-sm" disabled={pending && busyId === r.connectionId} onClick={() => retry(r.connectionId)}>
                {pending && busyId === r.connectionId ? "Sending…" : "Send again"}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
