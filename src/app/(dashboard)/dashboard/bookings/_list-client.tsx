"use client";

/**
 * Bookings list: the stays that matter now on top, then the days ahead, then
 * the past. Search and chips narrow it without a round trip; ticked rows can
 * be saved as a CSV file.
 */

import { ChannelMark } from "@/components/channels/channel-mark";
import * as React from "react";
import Link from "next/link";
import { FilterBar, type FilterDef } from "@/components/dashboard/filter-bar";
import { StateDot, VillaThumb, type Tone } from "@/components/dashboard/work-page";
import { StayTime, type StayTimeVM } from "@/components/stay-times/stay-time";
import { EmptyState } from "@/components/ui/empty-state";
import { toCsv } from "@/lib/export/csv";
import { nightsBetween, stayDay } from "@/lib/stay-dates";
import type { ActiveFilter } from "@/lib/url-state";

export interface BookingRowVM {
  id: string;
  bookingCode: string;
  villaCode: string;
  photo?: string;
  channelKey: string | null;
  channelName: string | null;
  guestName: string | null;
  /** Raw ISO YYYY-MM-DD (the client formats + derives arrival state). */
  checkIn: string;
  checkOut: string;
  nights: number;
  /** Null = this person does not see money. */
  grossUsdFormatted: string | null;
  status: string;
  /** The arrival or departure hour, where one matters now. */
  time?: StayTimeVM;
}

/** Rows shown before "Show more". */
const PAGE = 20;

function channelOf(key: string | null, name: string | null): { label: string } {
  const k = (key ?? "").toLowerCase();
  if (k.includes("airbnb")) return { label: "Airbnb" };
  if (k.includes("booking")) return { label: "Booking.com" };
  if (k.includes("agoda")) return { label: "Agoda" };
  if (k.includes("travel") || k === "ta") return { label: "Travel agent" };
  return { label: k.includes("direct") || !k ? "Direct" : (name ?? "Direct") };
}

type GroupId = "now" | "week" | "later" | "past";
const GROUPS: { id: GroupId; title: string }[] = [
  { id: "now", title: "Today and staying now" },
  { id: "week", title: "Next 7 days" },
  { id: "later", title: "Later" },
  { id: "past", title: "Past and cancelled" },
];

function place(r: BookingRowVM, today: string): { group: GroupId; tone: Tone; label: string } {
  if (r.status === "cancelled") return { group: "past", tone: "quiet", label: "Cancelled" };
  if (r.status === "no_show") return { group: "past", tone: "quiet", label: "No show" };
  if (r.status === "checked_out" || r.checkOut < today) return { group: "past", tone: "quiet", label: "Checked out" };
  if (r.checkOut === today) return { group: "now", tone: "warn", label: "Leaves today" };
  if (r.checkIn === today) return { group: "now", tone: "danger", label: r.status === "checked_in" ? "Arrived today" : "Arrives today" };
  if (r.checkIn < today) return { group: "now", tone: "ok", label: "Staying" };
  const ahead = nightsBetween(today, r.checkIn);
  const label = r.status === "tentative" || r.status === "inquiry" ? "Not confirmed" : ahead === 1 ? "Tomorrow" : `In ${ahead} days`;
  return { group: ahead <= 7 ? "week" : "later", tone: label === "Not confirmed" ? "warn" : "ok", label };
}

const FILTER_DEFS: FilterDef[] = [
  {
    key: "status",
    label: "Status",
    options: [
      { value: "confirmed", label: "Confirmed" },
      { value: "checked_in", label: "In-house" },
      { value: "checked_out", label: "Checked out" },
      { value: "cancelled", label: "Cancelled" },
    ],
  },
  {
    key: "channel",
    label: "Channel",
    options: [
      { value: "airbnb", label: "Airbnb" },
      { value: "booking", label: "Booking.com" },
      { value: "direct", label: "Direct" },
      { value: "agoda", label: "Agoda" },
    ],
  },
  {
    key: "date",
    label: "Date",
    multi: false,
    options: [
      { value: "this-month", label: "This month" },
      { value: "next-30", label: "Next 30 days" },
      { value: "last-30", label: "Last 30 days" },
      { value: "all", label: "All time" },
    ],
  },
];

function dateMatches(checkIn: string, value: string, today: string): boolean {
  const ahead = nightsBetween(today, checkIn);
  if (value === "next-30") return ahead >= 0 && ahead <= 30;
  if (value === "last-30") return ahead <= 0 && ahead >= -30;
  if (value === "this-month") return checkIn.slice(0, 7) === today.slice(0, 7);
  return true;
}

export function BookingsListClient({
  rows,
  initialActive,
  today,
}: {
  rows: BookingRowVM[];
  initialActive: ActiveFilter[];
  /** Today in Bali, YYYY-MM-DD. */
  today: string;
}) {
  const [active, setActive] = React.useState<ActiveFilter[]>(initialActive);
  const [search, setSearch] = React.useState("");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [limit, setLimit] = React.useState(PAGE);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !`${r.bookingCode} ${r.villaCode} ${r.guestName ?? ""}`.toLowerCase().includes(q)) return false;
      for (const f of active) {
        if (!f.values.length) continue;
        if (f.key === "status" && !f.values.includes(r.status)) return false;
        if (f.key === "channel") {
          const ck = (r.channelKey ?? "direct").toLowerCase();
          if (!f.values.some((v) => ck.includes(v))) return false;
        }
        if (f.key === "date" && !dateMatches(r.checkIn, f.values[0]!, today)) return false;
      }
      return true;
    });
  }, [rows, active, search, today]);

  const shown = filtered.slice(0, limit).map((r) => ({ r, at: place(r, today) }));
  const counts = new Map<GroupId, number>();
  for (const r of filtered) {
    const { group } = place(r, today);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function saveSelected() {
    const money = rows.some((r) => r.grossUsdFormatted !== null);
    const csv = toCsv(
      ["booking_code", "villa_code", "guest", "channel", "check_in", "check_out", "nights", "status", ...(money ? ["gross"] : [])],
      rows
        .filter((r) => selected.has(r.id))
        .map((r) => [
          r.bookingCode, r.villaCode, r.guestName ?? "", channelOf(r.channelKey, r.channelName).label, r.checkIn, r.checkOut, r.nights, r.status,
          ...(money ? [r.grossUsdFormatted ?? ""] : []),
        ]),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `bookings-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="work-tools">
        <FilterBar
          filters={FILTER_DEFS}
          active={active}
          onChange={setActive}
          onSearchChange={setSearch}
          searchPlaceholder="Search villa, guest, code…"
        />
        {selected.size > 0 && (
          <div className="picked" role="status">
            <span>{selected.size} selected</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={saveSelected}>
              Save as CSV
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </div>
        )}
      </div>

      {filtered.length === 0 && (
        <EmptyState variant="no-results" title="No bookings match" body="Try clearing a filter or widening the date range." />
      )}

      {GROUPS.map((g) => {
        const mine = shown.filter((x) => x.at.group === g.id);
        if (mine.length === 0) return null;
        return (
          <div key={g.id} className="work-group">
            <h3>
              {g.title} <span>{counts.get(g.id)}</span>
            </h3>
            <ul className="stays">
              {mine.map(({ r, at }) => {
                const channel = channelOf(r.channelKey, r.channelName);
                const total = nightsBetween(r.checkIn, r.checkOut);
                const gone = Math.min(total, Math.max(0, nightsBetween(r.checkIn, today)));
                return (
                  <li key={r.id} data-past={g.id === "past" ? "" : undefined} data-picked={selected.has(r.id) ? "" : undefined}>
                    <label className="pick">
                      <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.bookingCode}`} />
                    </label>
                    <VillaThumb url={r.photo} code={r.villaCode} />
                    <div className="who">
                      <Link href={`/dashboard/bookings/${r.id}`}>{r.guestName ?? "Guest name not given"}</Link>
                      <small>
                        {r.villaCode} · {r.bookingCode}
                      </small>
                    </div>
                    <div className="when">
                      <b>
                        {stayDay(r.checkIn)} to {stayDay(r.checkOut)}
                      </b>
                      {g.id === "now" && r.checkIn < today && r.checkOut > today ? (
                        <span className="run">
                          <i aria-hidden>
                            <u style={{ width: `${(gone / total) * 100}%` }} />
                          </i>
                          night {gone + 1} of {total}
                        </span>
                      ) : (
                        <small>
                          {r.nights} {r.nights === 1 ? "night" : "nights"}
                        </small>
                      )}
                    </div>
                    <span className="channel-pill">
                      <ChannelMark channel={r.channelKey} name={channel.label} />
                      {channel.label}
                    </span>
                    <div className="state">
                      <StateDot tone={at.tone}>{at.label}</StateDot>
                      {r.time && <StayTime bookingId={r.id} guest={r.guestName ?? r.bookingCode} time={r.time} />}
                    </div>
                    {r.grossUsdFormatted !== null && <span className="sum">{r.grossUsdFormatted}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      {filtered.length > limit && (
        <div className="work-more">
          <button type="button" className="btn btn-secondary" onClick={() => setLimit((n) => n + PAGE * 2)}>
            Show more
          </button>
          <span>
            {limit} of {filtered.length}
          </span>
        </div>
      )}
    </>
  );
}
