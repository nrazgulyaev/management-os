"use client";

import { useMemo, useState, useTransition } from "react";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";
import { sendVillaToChannelAction } from "@/features/channels/manager-actions";
import type { AriGridData } from "@/features/channels/manager";

function fmtDay(iso: string): { dow: string; dn: string; weekend: boolean } {
  const d = new Date(`${iso}T00:00:00.000Z`);
  const day = d.getUTCDay();
  return {
    dow: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
    dn: String(d.getUTCDate()),
    weekend: day === 0 || day === 6,
  };
}

/** "270" or "4.3m": the currency is said once, above the grid. */
function rateLabel(minor: string): string {
  const major = Number(BigInt(minor)) / 100;
  if (major === 0) return "No price";
  return new Intl.NumberFormat("en-GB", major >= 10_000 ? { notation: "compact", maximumFractionDigits: 1 } : { maximumFractionDigits: 0 }).format(major);
}

export function AriPushGrid({ data }: { data: AriGridData }) {
  const [channelKey, setChannelKey] = useState(data.channelKeys[0]?.key ?? "");
  const [pending, startTransition] = useTransition();
  const [busyVilla, setBusyVilla] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ villaId: string; ok: boolean; msg: string } | null>(
    null,
  );

  const today = data.anchor;
  const headerDays = useMemo(() => data.dates.map(fmtDay), [data.dates]);

  function pushVilla(villaId: string) {
    if (!channelKey) return;
    setBusyVilla(villaId);
    const fd = new FormData();
    fd.set("villaId", villaId);
    fd.set("channelKey", channelKey);
    startTransition(async () => {
      const res = await sendVillaToChannelAction(null, fd);
      setBusyVilla(null);
      setFlash({
        villaId,
        ok: res.ok,
        msg: res.ok ? res.message ?? "Sent" : res.error,
      });
    });
  }

  if (data.villas.length === 0) {
    return (
      <p className="text-sm text-ink-3">
        No active villas yet. Add a villa to see its calendar here.
      </p>
    );
  }

  const channelName =
    data.channelKeys.find((c) => c.key === channelKey)?.name ?? "channel";

  const connectedCount = data.villas.filter((v) => v.connected.includes(channelKey)).length;

  const currency = data.villas[0].cells[0]?.currency;

  return (
    <>
      <div className="nights-top">
        {data.channelKeys.length > 0 && (
          <label>
            <span>Channel</span>
            <select value={channelKey} onChange={(e) => setChannelKey(e.target.value)} className="select">
              {data.channelKeys.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="case-none">
          {connectedCount === 0 ? `No villa is linked to ${channelName}` : `${connectedCount} of ${data.villas.length} villas linked to ${channelName}`}.
          {currency ? ` Prices in ${currency}, from your price rules.` : ""}
        </p>
      </div>

      {flash && (
        <p role="status" className={flash.ok ? "text-ok" : "text-danger"}>
          {data.villas.find((v) => v.villaId === flash.villaId)?.villaName}: {flash.msg}
        </p>
      )}

      <div className="nights-scroll" tabIndex={0} role="region" aria-label="Free nights by villa">
        <table className="nights">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Villa</span>
              </th>
              {data.dates.map((iso, i) => (
                <th key={iso} scope="col" data-weekend={headerDays[i].weekend || undefined} data-today={iso === today || undefined}>
                  <small>{headerDays[i].dow}</small>
                  {i === 0 || headerDays[i].dn === "1" ? stayDay(iso) : headerDays[i].dn}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.villas.map((v) => (
              <tr key={v.villaId}>
                <th scope="row">
                  {v.villaName}
                  {v.connected.includes(channelKey) && (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={pending && busyVilla === v.villaId} onClick={() => pushVilla(v.villaId)}>
                      {pending && busyVilla === v.villaId ? "Sending…" : "Send now"}
                    </button>
                  )}
                </th>
                {v.cells.map((c) => (
                  <td
                    key={c.date}
                    data-shut={!c.available || undefined}
                    title={c.available ? (BigInt(c.rateMinor) === 0n ? "Free, no price set" : `Free, ${formatMoneyMinor(BigInt(c.rateMinor), c.currency)}`) : c.reason === "guest_booking" ? "Booked" : "Closed"}
                  >
                    <span>{c.available ? rateLabel(c.rateMinor) : c.reason === "guest_booking" ? "Booked" : "Closed"}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
