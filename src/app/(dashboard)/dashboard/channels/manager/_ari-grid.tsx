"use client";

import type { CSSProperties } from "react";
import { useMemo, useState, useTransition } from "react";
import { formatMoneyMinor } from "@/lib/money";
import { sendVillaToChannelAction } from "@/features/channels/manager-actions";
import type { AriGridData } from "@/features/channels/manager";

function fmtDay(iso: string): { dow: string; dn: string; weekend: boolean } {
  const d = new Date(`${iso}T00:00:00.000Z`);
  const day = d.getUTCDay();
  return {
    dow: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }).toLowerCase(),
    dn: String(d.getUTCDate()).padStart(2, "0"),
    weekend: day === 0 || day === 6,
  };
}

/** Compact rate label from minor units (e.g. 4250000 → "425" for k display). */
function rateLabel(minor: string, currency: string): string {
  if (BigInt(minor) === 0n) return "open";
  const major = Number(BigInt(minor)) / 100;
  if (major >= 1000) return `${Math.round(major / 1000)}k`;
  return formatMoneyMinor(BigInt(minor), currency).replace(/[^\d.,]/g, "");
}

export function AriPushGrid({ data }: { data: AriGridData }) {
  const [channelKey, setChannelKey] = useState(data.channelKeys[0]?.key ?? "");
  const [pending, startTransition] = useTransition();
  const [busyVilla, setBusyVilla] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ villaId: string; ok: boolean; msg: string } | null>(
    null,
  );

  const dateStart = data.dates[0];
  const dateEnd = data.dates[data.dates.length - 1];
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

  return (
    <div className="flex flex-col gap-3.5">
      {/* Toolbar — mirrors the mock filter-bar */}
      <div className="filter-bar mb-0">
        <label className="field-label" htmlFor="ari-channel">
          Channel
        </label>
        <select
          id="ari-channel"
          value={channelKey}
          onChange={(e) => setChannelKey(e.target.value)}
          className="select max-w-[200px]"
        >
          {data.channelKeys.length === 0 ? (
            <option value="">No active OTA channels</option>
          ) : (
            data.channelKeys.map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))
          )}
        </select>
        <span className="divider" />
        <span className="font-mono text-[11px] text-ink-3">
          {dateStart} — {dateEnd} · {data.dates.length} nights
        </span>
        <span className="font-mono text-[11px] text-ink-3">
          {connectedCount} of {data.villas.length} villas connected to {channelName}
        </span>
      </div>

      {flash && (
        <p role="status" className={"text-[12.5px] " + (flash.ok ? "text-ok" : "text-danger")}>
          {data.villas.find((v) => v.villaId === flash.villaId)?.villaName}: {flash.msg}
        </p>
      )}

      {/* ChannelGrid-styled ARI matrix */}
      <div className="overflow-x-auto">
        <div
          className="channel-grid"
          style={{ "--cols": data.dates.length } as CSSProperties}
        >
          <div className="cg-head">
            <div className="corner">villa · {channelName}</div>
            {data.dates.map((iso, i) => {
              const d = headerDays[i];
              const cls = `day${d.weekend ? " weekend" : ""}${iso === today ? " today" : ""}`;
              return (
                <div key={iso} className={cls}>
                  <div className="dow">{d.dow}</div>
                  <div className="dn">{d.dn}</div>
                </div>
              );
            })}
          </div>

          {data.villas.map((v) => (
            <div className="cg-row ch-terra" key={v.villaId}>
              <div className="label">
                <span className="ch" aria-hidden />
                <span className="truncate">{v.villaName}</span>
                {v.connected.includes(channelKey) && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm ml-auto !px-2.5 !py-1"
                    disabled={pending && busyVilla === v.villaId}
                    onClick={() => pushVilla(v.villaId)}
                  >
                    {pending && busyVilla === v.villaId ? "Sending…" : "Send now"}
                  </button>
                )}
              </div>
              {v.cells.map((c, i) => {
                const d = headerDays[i];
                const cls = [
                  "cg-cell",
                  d?.weekend ? "weekend" : "",
                  c.available ? "" : "booked",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <div
                    key={c.date}
                    className={cls}
                    title={
                      c.available
                        ? `Open · ${BigInt(c.rateMinor) === 0n ? "no nightly rate set" : formatMoneyMinor(BigInt(c.rateMinor), c.currency)}`
                        : `Closed · ${(c.reason ?? "unavailable").replaceAll("_", " ")}`
                    }
                  >
                    {c.available ? (
                      <span className="rate">{rateLabel(c.rateMinor, c.currency)}</span>
                    ) : (
                      <span className="rate text-[9.5px] uppercase tracking-wide">
                        {c.reason === "guest_booking" ? "bk" : "—"}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}

          <div className="cg-legend">
            <span className="item">
              <span className="sw sw-ink" />
              open · current nightly rate, if set
            </span>
            <span className="item">
              <span className="sw sw-ok" />
              closed
            </span>
            <span className="ml-auto font-mono text-[10.5px] text-ink-4">
              prices sent to a channel come from the pricing rules
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
