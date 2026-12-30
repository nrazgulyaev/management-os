"use client";

import { showMoment } from "@/lib/display";
import * as React from "react";
import { StateDot } from "@/components/dashboard/work-page";
import {
  rotateVillaIcalTokenAction,
  revokeVillaIcalTokenAction,
} from "@/features/integrations/calendar-export/actions";

/**
 * ICAL-EXPORT-1 — per-villa outbound feed manager (client island on the
 * calendar-feeds page). Generate/rotate shows the feed URL ONCE (only the
 * hash persists server-side); copy it into the OTA's "import calendar".
 * Revoke immediately 404s the old URL.
 */

export interface IcalExportRow {
  villaId: string;
  villaLabel: string;
  tokenPrefix: string | null;
  lastAccessedAt: string | null;
  accessCount: number;
}

/**
 * CHANNEL-MANAGER-W1 — one URL per channel: `?exclude=<channel>` leaves that
 * channel's own reservations out of what it imports back.
 */
function channelUrls(feedUrl: string): { label: string; url: string }[] {
  const withExclude = (c: string) =>
    `${feedUrl}${feedUrl.includes("?") ? "&" : "?"}exclude=${c}`;
  return [
    { label: "Airbnb", url: withExclude("airbnb") },
    { label: "Booking.com", url: withExclude("booking") },
    { label: "Vrbo", url: withExclude("vrbo") },
    { label: "Other calendars", url: feedUrl },
  ];
}

export function IcalExportManager({ rows }: { rows: IcalExportRow[] }) {
  const [pendingVilla, setPendingVilla] = React.useState<string | null>(null);
  const [revealed, setRevealed] = React.useState<{
    villaId: string;
    feedUrl: string;
  } | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function onRotate(villaId: string) {
    setError(null);
    setPendingVilla(villaId);
    try {
      const r = await rotateVillaIcalTokenAction({ villaId });
      if (r.ok) {
        setRevealed({ villaId, feedUrl: r.feedUrl });
        setCopied(null);
      } else {
        setError(r.error);
      }
    } finally {
      setPendingVilla(null);
    }
  }

  async function onRevoke(villaId: string) {
    setError(null);
    setPendingVilla(villaId);
    try {
      const r = await revokeVillaIcalTokenAction({ villaId });
      if (!r.ok) setError(r.error);
      if (revealed?.villaId === villaId) setRevealed(null);
    } finally {
      setPendingVilla(null);
    }
  }

  async function onCopy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard unavailable — the URL is selectable in the input below.
    }
  }

  if (rows.length === 0) return <p className="case-none">Add a villa first, then its address appears here.</p>;

  return (
    <>
      {error && (
        <p className="text-danger" role="alert">
          {error}
        </p>
      )}
      <ul className="stays outs">
        {rows.map((r) => (
          <li key={r.villaId}>
            <div className="who">
              <b>{r.villaLabel.replace(" · ", ", ")}</b>
              <small>
                {!r.tokenPrefix
                  ? "Platforms do not see the dates taken here"
                  : r.accessCount === 0
                    ? "No platform has read it yet"
                    : `Read ${r.accessCount} ${r.accessCount === 1 ? "time" : "times"}${r.lastAccessedAt ? `, last on ${showMoment(r.lastAccessedAt)}` : ""}`}
              </small>
            </div>
            <StateDot tone={r.tokenPrefix ? "ok" : "quiet"}>{r.tokenPrefix ? "On" : "Off"}</StateDot>
            <div className="quiet-acts">
              <button type="button" className="btn" disabled={pendingVilla === r.villaId} onClick={() => onRotate(r.villaId)}>
                {pendingVilla === r.villaId ? "Working…" : r.tokenPrefix ? "New address" : "Get an address"}
              </button>
              {r.tokenPrefix && (
                <button type="button" className="btn" disabled={pendingVilla === r.villaId} onClick={() => onRevoke(r.villaId)}>
                  Switch off
                </button>
              )}
            </div>
            {revealed?.villaId === r.villaId && (
              <div className="addresses">
                <p>Copy the address now, it is shown only once. Each platform gets its own: paste it into “Import calendar” there. Any older address has stopped working.</p>
                {channelUrls(revealed.feedUrl).map((c) => (
                  <label key={c.label}>
                    <span>{c.label}</span>
                    <input readOnly value={c.url} className="input" onFocus={(e) => e.currentTarget.select()} />
                    <button type="button" className="btn btn-secondary" aria-label={`Copy the address for ${c.label}`} onClick={() => onCopy(c.url)}>
                      {copied === c.url ? "Copied" : "Copy"}
                    </button>
                  </label>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
