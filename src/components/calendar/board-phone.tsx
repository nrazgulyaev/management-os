"use client";

import { ChannelMark } from "@/components/channels/channel-mark";
import * as React from "react";
import type { BoardStay, BoardVilla } from "@/features/calendar/board-types";
import { poolHint, poolText } from "@/features/sales-types/pool-count";
import { CellFace, cellLabel, Dot } from "./board-grid";
import { addDaysIso, channelLabel, dayMonth, daysBetween, isWeekend, longDay, matches, plural, stayOn, weekday, type BoardPool, type BoardStore, type Filters, type Group, type Selection } from "./board-math";

const WEEK = 7;

/**
 * The calendar on a phone: each villa with a week of large buttons. Tap a night,
 * tap the last one, tap other villas to add them; the same edit form opens below.
 */
export function BoardPhone({
  store,
  villas,
  groups,
  pools,
  onFold,
  byVilla,
  start,
  end,
  today,
  filters,
  selection,
  onNeed,
  onSelect,
  onOpenStay,
}: {
  store: BoardStore;
  villas: BoardVilla[];
  groups: Group[];
  pools: BoardPool[];
  onFold: (projectId: string) => void;
  byVilla: Map<string, BoardStay[]>;
  start: string;
  end: string;
  today: string;
  filters: Filters;
  selection: Selection | null;
  onNeed: (from: string, to: string) => void;
  onSelect: (s: Selection | null) => void;
  onOpenStay: (s: BoardStay) => void;
}) {
  const [from, setFrom] = React.useState(today);
  const dates = Array.from({ length: WEEK }, (_, i) => addDaysIso(from, i)).filter((d) => d < end);
  React.useEffect(() => onNeed(from, addDaysIso(from, WEEK)), [from, onNeed]);
  const go = (d: string) => setFrom(d < start ? start : d >= end ? addDaysIso(end, -WEEK) : d);

  const tap = (v: BoardVilla, d: string) => {
    if (!selection) return onSelect({ villaIds: [v.id], from: d, to: addDaysIso(d, 1) });
    if (!selection.villaIds.includes(v.id)) return onSelect({ ...selection, villaIds: [...selection.villaIds, v.id] });
    if (d < selection.from) return onSelect({ ...selection, from: d });
    if (d >= selection.to) return onSelect({ ...selection, to: addDaysIso(d, 1) });
    // A tap inside: take this villa out, or start again.
    if (selection.villaIds.length > 1) return onSelect({ ...selection, villaIds: selection.villaIds.filter((id) => id !== v.id) });
    onSelect(null);
  };

  return (
    <div className="lc-phone">
      <div className="lc-week">
        <button type="button" className="btn btn-secondary" aria-label="Previous week" onClick={() => go(addDaysIso(from, -WEEK))} disabled={from <= start}>
          ‹
        </button>
        <label>
          <span>
            {dayMonth(from)} to {dayMonth(dates[dates.length - 1])}
          </span>
          <input type="date" aria-label="Go to date" value={from} min={start} max={addDaysIso(end, -1)} onChange={(e) => e.target.value && go(e.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary" aria-label="Next week" onClick={() => go(addDaysIso(from, WEEK))} disabled={addDaysIso(from, WEEK) >= end}>
          ›
        </button>
      </div>
      <div className="lc-weekdays" aria-hidden>
        {dates.map((d) => (
          <span key={d} className={d === today ? "is-today" : isWeekend(d) ? "is-weekend" : undefined}>
            {weekday(d)}
            <strong>{Number(d.slice(8))}</strong>
          </span>
        ))}
      </div>
      {pools.map((pool) => (
        <section key={pool.id} className="lc-phone-pool" aria-label={`${pool.name}: free villas`}>
          <h3>
            {pool.name} <small>free villas</small>
          </h3>
          <div>
            {dates.map((d) => {
              const n = store.poolNight(pool.id, d);
              return (
                <span key={d} data-full={n && n.of > 0 && n.free.length === 0 ? "" : undefined} aria-label={n ? `${longDay(d)}: ${n.of ? `${poolText(n)} free. ` : ""}${poolHint(n)}` : undefined} role="img">
                  {n && poolText(n)}
                </span>
              );
            })}
          </div>
        </section>
      ))}
      {(groups.length > 0 ? groups : [null]).map((g, at) => (
        <React.Fragment key={g?.id ?? "all"}>
          {g && (
            <button type="button" className="lc-fold" aria-expanded={!g.folded} onClick={() => onFold(g.id)}>
              <span aria-hidden>▾</span>
              <strong>{g.name}</strong>
              <small>{plural(g.count, "villa")}</small>
            </button>
          )}
          <ul>
            {(g ? villas.slice(g.before, groups[at + 1]?.before) : villas).map((v) => (
              <li key={v.id}>
                <h3>
                  <Dot ready={v.ready} />
                  {v.name} {!g && <small>{v.project}</small>}
                </h3>
                <div className="lc-ribbon">
                  {dates.map((d, i) => {
                    const stay = stayOn(byVilla.get(v.id), d);
                    const n = store.night(v.id, d);
                    const chosen = !!selection?.villaIds.includes(v.id) && selection.from <= d && d < selection.to;
                    const opens = stay && (stay.from === d || d === dates[0]);
                    return (
                      <button
                        key={d}
                        type="button"
                        className={`lc-tap${stay ? " is-taken" : ""}${chosen ? " is-selected" : ""}${isWeekend(d) ? " is-weekend" : ""}${stay && !matches(stay, filters) ? " is-pale" : ""}${stay && stay.from !== d && d !== dates[0] ? " goes-on" : ""}`}
                        data-kind={stay?.kind}
                        data-channel={stay?.channelKey ?? undefined}
                        aria-pressed={stay ? undefined : chosen}
                        aria-label={stay ? `${v.name}, ${longDay(d)}: ${stay.label}` : cellLabel(v, d, n, undefined)}
                        style={opens ? ({ "--span": Math.min(daysBetween(d, stay.to), dates.length - i) } as React.CSSProperties) : undefined}
                        disabled={!stay && d < today}
                        onClick={() => (stay && !selection ? onOpenStay(stay) : tap(v, d))}
                      >
                        {stay ? opens ? <><strong>{stay.label}</strong><small className="ch-label">{channelLabel(stay) && <ChannelMark channel={stay.channelKey} name={channelLabel(stay)} />}{channelLabel(stay)}</small></> : null : n ? <CellFace n={n} /> : "…"}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </React.Fragment>
      ))}
    </div>
  );
}
