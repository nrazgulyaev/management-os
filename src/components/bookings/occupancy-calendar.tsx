"use client";

import { ChannelMark } from "@/components/channels/channel-mark";
import { humanize } from "@/lib/display";
import * as React from "react";
import Link from "next/link";
import { CareIcon } from "@/components/villa-care/care-kind";
import { CarePopover } from "@/components/villa-care/care-popover";
import { CARE, CARE_KINDS } from "@/features/villa-care/care-plan";
import type { CareVisit } from "@/features/villa-care/board";
import type { CalendarBlock, CalendarVillaRow } from "@/features/bookings/bookings-cabinet-queries";
import { poolHint, poolText, type PoolNights } from "@/features/sales-types/pool-count";
import { blockSpan, lanes, occupancy } from "@/features/bookings/occupancy";
import { nightsBetween, stayDay } from "@/lib/stay-dates";

/**
 * Occupancy calendar: villas down, nights across. The window is `startIso` +
 * `nights`. A bar opens the booking; hovering or focusing it shows the details.
 * The first line says how many villas are still free each night. Care visits,
 * when given, stand on their own line under the stays of a villa.
 */

const KINDS: { id: CalendarBlock["kind"]; label: string }[] = [
  { id: "confirmed", label: "Confirmed" },
  { id: "hold", label: "Hold" },
  { id: "owner", label: "Owner stay" },
  { id: "conflict", label: "Double booking" },
];

const STATUS_LABEL: Record<string, string> = {
  confirmed: "Confirmed",
  checked_in: "Checked in",
  checked_out: "Checked out",
  tentative: "Not confirmed yet",
  inquiry: "Inquiry",
  owner_stay: "Owner stay",
  hold: "Hold",
  conflict: "Double booking, needs a decision",
};

const CARE_STATES = [
  { id: "suggested", label: "Good day for care" },
  { id: "planned", label: "Care planned" },
  { id: "clash", label: "Has to move" },
];

/** One look for a day: what needs attention wins over what is settled. */
function pillState(visits: CareVisit[]): string {
  if (visits.some((v) => v.clash)) return "clash";
  return ["planned", "suggested", "done"].find((s) => visits.some((v) => v.state === s))!;
}

const DAY_MS = 86_400_000;
const TIP_W = 270;

export function OccupancyCalendar({
  timeline,
  nights = 14,
  startIso,
  today,
  photos = {},
  care = [],
  pools = [],
  canPlanCare = false,
}: {
  timeline: CalendarVillaRow[];
  nights?: number;
  /** First night, YYYY-MM-DD. */
  startIso: string;
  /** Today in Bali, YYYY-MM-DD. */
  today: string;
  /** Villa id to photo. */
  photos?: Record<string, string>;
  /** Care visits inside the window. */
  care?: CareVisit[];
  /** Pools sold as one listing: how many of their villas are free each night. */
  pools?: PoolNights[];
  canPlanCare?: boolean;
}) {
  const [open, setOpen] = React.useState<{ villaId: string; date: string; anchor: DOMRect } | null>(null);
  const closeCare = React.useCallback(() => setOpen(null), []);
  const [tip, setTip] = React.useState<{ x: number; y: number; block: CalendarBlock } | null>(null);

  const days = Array.from({ length: nights }, (_, i) => {
    const d = new Date(Date.parse(`${startIso}T00:00:00Z`) + i * DAY_MS);
    const iso = d.toISOString().slice(0, 10);
    return {
      iso,
      weekday: d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }).slice(0, 2),
      day: d.getUTCDate(),
      month: d.getUTCDate() === 1 ? d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }) : null,
      mark: iso === today ? "today" : [0, 6].includes(d.getUTCDay()) ? "weekend" : undefined,
    };
  });
  const { freeByNight } = occupancy(timeline, startIso, nights);

  const show = (block: CalendarBlock, x: number, y: number) =>
    setTip({ block, x: Math.max(8, x + TIP_W + 14 > window.innerWidth ? x - TIP_W : x + 14), y: y + 14 });
  const events = (block: CalendarBlock) => ({
    onMouseMove: (e: React.MouseEvent) => show(block, e.clientX, e.clientY),
    onMouseLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      const box = e.currentTarget.getBoundingClientRect();
      show(block, box.left, box.bottom - 6);
    },
    onBlur: () => setTip(null),
  });

  const careDays = new Map<string, Map<string, CareVisit[]>>();
  for (const visit of [...care].sort((a, b) => CARE_KINDS.indexOf(a.kind) - CARE_KINDS.indexOf(b.kind))) {
    const villaDays = careDays.get(visit.villaId) ?? new Map<string, CareVisit[]>();
    villaDays.set(visit.date, [...(villaDays.get(visit.date) ?? []), visit]);
    careDays.set(visit.villaId, villaDays);
  }
  const openRow = open && timeline.find((v) => v.villaId === open.villaId);
  const openVisits = (open && careDays.get(open.villaId)?.get(open.date)) || [];

  const used = new Set(timeline.flatMap((v) => v.blocks.map((b) => b.kind)));

  return (
    <div className="nt" style={{ "--nights": nights } as React.CSSProperties}>
      <div className="nt-scroll" tabIndex={0} role="region" aria-label="Occupancy by villa and night">
        <div className="nt-body">
          <div className="nt-row head">
            <div className="name">Villa</div>
            <div className="cells">
              {days.map((d) => (
                <div key={d.iso} data-mark={d.mark}>
                  <small>{d.month ?? d.weekday}</small>
                  <b>{d.day}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="nt-row free">
            <div className="name">Free villas</div>
            <div className="cells">
              {freeByNight.map((n, i) => (
                <div key={days[i]!.iso} data-mark={days[i]!.mark} data-full={n === 0 ? "" : undefined}>
                  {n === 0 ? "Full" : n}
                </div>
              ))}
            </div>
          </div>
          {pools.map((p) => (
            <div key={p.id} className="nt-row free pool">
              <div className="name" title={p.name}>
                <span>{p.name}</span>
              </div>
              <div className="cells">
                {p.nights.map((n, i) => (
                  <div key={days[i]!.iso} data-mark={days[i]!.mark} data-full={n.of > 0 && n.free.length === 0 ? "" : undefined} title={poolHint(n)}>
                    {poolText(n)}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {timeline.map((v) => {
            const placed = lanes(v.blocks);
            const count = Math.max(1, ...placed.map((p) => p.lane + 1));
            const photo = photos[v.villaId];
            return (
              <div key={v.villaId} className="nt-row" data-care={careDays.has(v.villaId) ? "" : undefined} style={{ "--lanes": count } as React.CSSProperties}>
                <Link href={`/dashboard/villas/${v.villaId}`} className="name">
                  <span className="desk-thumb" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined} aria-hidden />
                  <span className="who">
                    <b>{v.villaName ?? v.villaCode}</b>
                    {v.villaName && <small>{v.villaCode}</small>}
                  </span>
                </Link>
                <div className="cells">
                  {days.map((d) => (
                    <div key={d.iso} data-mark={d.mark} />
                  ))}
                  {placed.map(({ block, lane }) => {
                    const span = blockSpan(block, startIso, nights);
                    if (!span) return null;
                    const props = {
                      className: "nt-bar",
                      "data-kind": block.kind,
                      "data-before": block.checkIn < startIso ? "" : undefined,
                      "data-after": nightsBetween(startIso, block.checkOut) > nights ? "" : undefined,
                      style: {
                        left: `calc(${(span.from / nights) * 100}% + 3px)`,
                        width: `calc(${((span.to - span.from) / nights) * 100}% - 6px)`,
                        "--lane": lane,
                      } as React.CSSProperties,
                      ...events(block),
                    };
                    return block.href ? (
                      <Link key={block.id} href={block.href} {...props}>
                        {block.channel && <ChannelMark channel={block.channel} />}
                        <span>{block.label}</span>
                      </Link>
                    ) : (
                      <div key={block.id} tabIndex={0} {...props}>
                        {block.channel && <ChannelMark channel={block.channel} />}
                        <span>{block.label}</span>
                      </div>
                    );
                  })}
                  {[...(careDays.get(v.villaId) ?? [])].map(([date, visits]) => {
                    const at = nightsBetween(startIso, date);
                    if (at < 0 || at >= nights) return null;
                    const isOpen = open?.villaId === v.villaId && open.date === date;
                    const state = pillState(visits);
                    return (
                      <button
                        key={date}
                        type="button"
                        className="care-pill"
                        data-state={state}
                        aria-haspopup="dialog"
                        aria-expanded={isOpen}
                        aria-label={`${stayDay(date)}: ${visits.map((c) => `${CARE[c.kind].label}, ${c.clash ? "has to move" : c.state}`).join("; ")}`}
                        style={{ left: `calc(${(at / nights) * 100}% + 4px)`, width: `calc(${100 / nights}% - 8px)` }}
                        onClick={(e) => setOpen(isOpen ? null : { villaId: v.villaId, date, anchor: e.currentTarget.getBoundingClientRect() })}
                      >
                        {visits.map((c) => (
                          <span key={c.key} data-soft={state !== "suggested" && c.state === "suggested" ? "" : undefined}>
                            <CareIcon kind={c.kind} />
                          </span>
                        ))}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <ul className="nt-key">
        {KINDS.filter((k) => used.has(k.id)).map((k) => (
          <li key={k.id}>
            <i data-kind={k.id} />
            {k.label}
          </li>
        ))}
        {CARE_KINDS.filter((k) => care.some((c) => c.kind === k)).map((k) => (
          <li key={k}>
            <i data-care>
              <CareIcon kind={k} />
            </i>
            {CARE[k].label}
          </li>
        ))}
        {CARE_STATES.filter((s) => care.some((c) => (c.clash ? "clash" : c.state) === s.id)).map((s) => (
          <li key={s.id}>
            <i data-care={s.id} />
            {s.label}
          </li>
        ))}
      </ul>
      {open && openRow && openVisits.length > 0 && (
        <CarePopover
          key={`${open.villaId} ${open.date}`}
          visits={openVisits}
          villa={openRow.villaName ?? openRow.villaCode}
          date={open.date}
          anchor={open.anchor}
          canPlan={canPlanCare}
          onClose={closeCare}
        />
      )}
      {tip && (
        <div className="nt-tip" style={{ left: tip.x, top: tip.y, width: TIP_W }} role="tooltip">
          <b>{tip.block.label}</b>
          <span>
            {stayDay(tip.block.checkIn)} to {stayDay(tip.block.checkOut)}, {nightsBetween(tip.block.checkIn, tip.block.checkOut)}{" "}
            {nightsBetween(tip.block.checkIn, tip.block.checkOut) === 1 ? "night" : "nights"}
          </span>
          <small>
            {tip.block.channel && <ChannelMark channel={tip.block.channel} />}
            {[STATUS_LABEL[tip.block.status ?? ""] ?? "Confirmed", tip.block.channel ? humanize(tip.block.channel) : null, tip.block.code]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </div>
      )}
    </div>
  );
}
