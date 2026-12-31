"use client";

import { ChannelMark } from "@/components/channels/channel-mark";
import * as React from "react";
import { poolHint, poolText } from "@/features/sales-types/pool-count";
import { READY_DOT_LABEL, type ReadyDot } from "@/features/readiness/lifecycle";
import { FLAG, type BoardStay, type BoardVilla } from "@/features/calendar/board-types";
import {
  addDaysIso, channelLabel, closureText, dayMonth, daysBetween, dropTarget, isWeekend, longDay, matches, money, monthName,
  plural, rectangle, rowLayout, shortPrice, stayOn, weekday, type BoardPool, type BoardStore, type Filters, type Group, type Selection,
} from "./board-math";

/**
 * Villas down, dates across. Only what is on screen is in the page, so a hundred
 * villas and a year scroll smoothly. Every mouse action has a key: arrows move,
 * Shift+arrows select, Enter opens, Escape clears.
 */

const COL = 64;
const ROW = 60;
const HEAD = 56;
const SIDE = 200;
const GROUP = 36;
const POOL = 32;
/** More pools than this scroll away with the villas, or they would cover them. */
const PINNED_POOLS = 4;
const EXTRA = 4;

type Cell = { row: number; date: string };
type Drag =
  | { kind: "select"; from: Cell }
  | { kind: "stay"; stay: BoardStay; how: "move" | "checkout"; x: number; y: number; moved: boolean };

export interface GridHandle {
  goTo: (date: string) => void;
  /** Back to the cell one was on. */
  focus: () => void;
}

export const BoardGrid = React.forwardRef<
  GridHandle,
  {
    store: BoardStore;
    /** Villas in rows; those of folded projects are not here. */
    villas: BoardVilla[];
    groups: Group[];
    /** Pools of these villas: free villas per night, above the villas. */
    pools: BoardPool[];
    onFold: (projectId: string) => void;
    byVilla: Map<string, BoardStay[]>;
    start: string;
    totalDays: number;
    today: string;
    filters: Filters;
    selection: Selection | null;
    canMove: boolean;
    onNeed: (from: string, to: string) => void;
    onSelect: (s: Selection | null) => void;
    /** The person is done choosing nights. */
    onSelected: () => void;
    onOpenStay: (s: BoardStay) => void;
    onDrop: (s: BoardStay, to: { villaId: string; checkIn: string; checkOut: string }) => void;
    onRefuse: (text: string) => void;
  }
>(function BoardGrid(p, handle) {
  const { store, villas, groups, pools, byVilla, start, totalDays, today, selection, onNeed } = p;
  const box = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState({ left: Math.max(0, daysBetween(start, today) - 1) * COL, top: 0, width: 1200, height: 700 });
  const [focus, setFocus] = React.useState<Cell>({ row: 0, date: today });
  const [anchor, setAnchor] = React.useState<Cell | null>(null);
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const [shift, setShift] = React.useState({ days: 0, rows: 0 });
  const wantFocus = React.useRef(false);

  const layout = React.useMemo(() => rowLayout(villas.length, groups, ROW, GROUP), [villas.length, groups]);
  // `top`: where the first villa starts. `cover`: how much of the top stays on screen while scrolling.
  const top = HEAD + pools.length * POOL;
  const cover = pools.length <= PINNED_POOLS ? top : HEAD;
  const row = Math.min(focus.row, Math.max(0, villas.length - 1));
  const x = (date: string) => daysBetween(start, date) * COL;

  const goTo = React.useCallback(
    (date: string) => box.current?.scrollTo({ left: Math.max(0, (daysBetween(start, date) - 1) * COL) }),
    [start],
  );
  React.useImperativeHandle(
    handle,
    () => ({ goTo, focus: () => box.current?.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]')?.focus({ preventScroll: true }) }),
    [goTo],
  );
  // Braces matter: newer browsers return a promise from scrollTo, and React would call it as a clean-up.
  React.useLayoutEffect(() => {
    goTo(today);
  }, [goTo, today]);

  // --- what is on screen
  React.useLayoutEffect(() => {
    const el = box.current!;
    let frame = 0;
    const read = () => {
      frame = 0;
      setView({ left: el.scrollLeft, top: el.scrollTop, width: el.clientWidth, height: el.clientHeight });
    };
    const later = () => (frame ||= requestAnimationFrame(read));
    read();
    el.addEventListener("scroll", later, { passive: true });
    const size = new ResizeObserver(later);
    size.observe(el);
    return () => {
      el.removeEventListener("scroll", later);
      size.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  const c1 = Math.max(0, Math.floor(view.left / COL) - EXTRA);
  const c2 = Math.min(totalDays, Math.ceil((view.left + view.width - SIDE) / COL) + EXTRA);
  const r1 = Math.max(0, layout.rowAt(view.top + cover - top) - EXTRA);
  const r2 = Math.min(villas.length, layout.rowAt(view.top + view.height - top) + 1 + EXTRA);
  const firstDate = addDaysIso(start, c1);
  const lastDate = addDaysIso(start, Math.max(c1, c2 - 1));
  React.useEffect(() => onNeed(firstDate, lastDate), [onNeed, firstDate, lastDate]);
  const dates = React.useMemo(() => Array.from({ length: c2 - c1 }, (_, i) => addDaysIso(firstDate, i)), [c1, c2, firstDate]);

  // --- keyboard
  const show = (cell: Cell) => {
    const el = box.current!;
    const cx = x(cell.date);
    const cy = layout.top(cell.row) + top - cover;
    if (cx < el.scrollLeft) el.scrollLeft = cx;
    else if (cx + COL > el.scrollLeft + el.clientWidth - SIDE) el.scrollLeft = cx + COL - el.clientWidth + SIDE;
    if (cy < el.scrollTop) el.scrollTop = cy;
    else if (cy + ROW > el.scrollTop + el.clientHeight - cover) el.scrollTop = cy + ROW - el.clientHeight + cover;
  };
  React.useEffect(() => {
    if (!wantFocus.current) return;
    const cell = box.current!.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]');
    if (cell) {
      wantFocus.current = false;
      cell.focus({ preventScroll: true });
    }
  }, [focus, view]);

  const last = addDaysIso(start, totalDays - 1);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (villas.length === 0 || (e.target as HTMLElement).closest(".lc-fold")) return;
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
      PageUp: [-10, 0], PageDown: [10, 0], Home: [0, -7], End: [0, 7],
    };
    const step = steps[e.key];
    if (step) {
      e.preventDefault();
      const moved = addDaysIso(focus.date, step[1]);
      const next = {
        row: Math.max(0, Math.min(villas.length - 1, row + step[0])),
        date: moved < start ? start : moved > last ? last : moved,
      };
      if (e.shiftKey) {
        const from = anchor ?? { row, date: focus.date };
        setAnchor(from);
        p.onSelect(rectangle(villas, from, next));
      } else setAnchor(null);
      wantFocus.current = true;
      setFocus(next);
      show(next);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const stay = stayOn(byVilla.get(villas[row].id), focus.date);
      if (stay && !anchor) p.onOpenStay(stay);
      else {
        if (!anchor) p.onSelect(rectangle(villas, { row, date: focus.date }, { row, date: focus.date }));
        p.onSelected();
      }
    } else if (e.key === "Escape") {
      setAnchor(null);
      p.onSelect(null);
    }
  };

  // --- pointer: choose nights, move a booking, change its check-out
  const cellAt = (e: { clientX: number; clientY: number }): Cell => {
    const r = box.current!.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left - SIDE + box.current!.scrollLeft) / COL);
    const line = layout.rowAt(e.clientY - r.top - top + box.current!.scrollTop);
    return {
      row: Math.max(0, Math.min(villas.length - 1, line)),
      date: addDaysIso(start, Math.max(0, Math.min(totalDays - 1, col))),
    };
  };
  const pointer = React.useRef({ clientX: 0, clientY: 0 });
  const follow = (d: Drag) => {
    const at = pointer.current;
    if (d.kind === "select") {
      const to = cellAt(at);
      p.onSelect(rectangle(villas, d.from, to));
      return;
    }
    const el = box.current!;
    const days = Math.round((at.clientX + el.scrollLeft - d.x) / COL);
    const from = villas.findIndex((v) => v.id === d.stay.villaId);
    const rows = d.how === "move" ? cellAt(at).row - from : 0;
    if (days !== shift.days || rows !== shift.rows) setShift({ days, rows });
  };
  const followRef = React.useRef(follow);
  followRef.current = follow;

  React.useEffect(() => {
    if (!drag) return;
    let live: Drag = drag;
    const onMove = (e: PointerEvent) => {
      pointer.current = { clientX: e.clientX, clientY: e.clientY };
      if (live.kind === "stay" && !live.moved) {
        if (Math.abs(e.clientX + box.current!.scrollLeft - live.x) + Math.abs(e.clientY - live.y) < 6) return;
        live = { ...live, moved: true };
        setDrag(live);
        return;
      }
      followRef.current(live);
    };
    const stop = (cancel: boolean) => {
      setDrag(null);
      setShift({ days: 0, rows: 0 });
      endRef.current(live, cancel);
    };
    const onUp = () => stop(false);
    const onCancel = () => stop(true);
    const onEsc = (e: KeyboardEvent) => e.key === "Escape" && stop(true);
    // Near an edge the calendar scrolls along.
    const timer = setInterval(() => {
      if (live.kind === "stay" && !live.moved) return;
      const el = box.current!;
      const r = el.getBoundingClientRect();
      const { clientX, clientY } = pointer.current;
      if (!clientX) return;
      const dx = clientX > r.right - 40 ? 24 : clientX < r.left + SIDE + 24 ? -24 : 0;
      const dy = clientY > r.bottom - 32 ? 16 : clientY < r.top + cover + 16 ? -16 : 0;
      if (dx || dy) {
        el.scrollBy(dx, dy);
        followRef.current(live);
      }
    }, 40);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onEsc);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onEsc);
    };
  }, [drag, cover]);

  const end = (d: Drag, cancelled: boolean) => {
    if (d.kind === "select") {
      if (cancelled) p.onSelect(null);
      else p.onSelected();
      return;
    }
    if (cancelled) return;
    if (!d.moved) return p.onOpenStay(d.stay);
    const { days, rows } = shift;
    if (days === 0 && rows === 0) return;
    const from = villas.findIndex((v) => v.id === d.stay.villaId);
    p.onDrop(d.stay, dropTarget(d.stay, d.how, days, villas[Math.max(0, Math.min(villas.length - 1, from + rows))].id));
  };
  const endRef = React.useRef(end);
  endRef.current = end;

  const startStay = (e: React.PointerEvent, stay: BoardStay, how: "move" | "checkout") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setFocus({ row: villas.findIndex((v) => v.id === stay.villaId), date: stay.from < firstDate ? firstDate : stay.from });
    if (stay.kind !== "booking" || !p.canMove) return p.onOpenStay(stay);
    if (stay.locked || (how === "move" && stay.onlyCheckout)) {
      if (stay.locked) p.onRefuse(stay.locked);
      return p.onOpenStay(stay);
    }
    pointer.current = { clientX: e.clientX, clientY: e.clientY };
    setDrag({ kind: "stay", stay, how, x: e.clientX + box.current!.scrollLeft, y: e.clientY, moved: false });
  };

  const selected = selection ? new Set(selection.villaIds) : null;

  return (
    <div
      ref={box}
      className={`lc-grid${drag?.kind === "stay" && drag.moved ? " is-dragging" : ""}`}
      role="grid"
      aria-label="Calendar: villas in rows, dates in columns"
      aria-rowcount={villas.length + groups.length + pools.length + 1}
      aria-colcount={totalDays + 1}
      aria-multiselectable
      onKeyDown={onKeyDown}
    >
      <div className="lc-plane" style={{ width: SIDE + totalDays * COL, height: top + layout.height }}>
        <div className="lc-head" role="row" aria-rowindex={1}>
          <div className="lc-corner" role="columnheader" aria-colindex={1}>
            <strong>{monthName(addDaysIso(start, Math.min(totalDays - 1, Math.floor(view.left / COL) + 1)))}</strong>
            <span>{plural(groups.length > 0 ? groups.reduce((n, g) => n + g.count, 0) : villas.length, "villa")}</span>
          </div>
          {dates.map((d) => (
            <div
              key={d}
              role="columnheader"
              aria-colindex={daysBetween(start, d) + 2}
              aria-label={longDay(d)}
              className={`lc-day${d === today ? " is-today" : ""}${isWeekend(d) ? " is-weekend" : ""}`}
              style={{ left: SIDE + x(d) }}
            >
              <span>{weekday(d)}</span>
              <strong>{d === today ? "Today" : d.endsWith("-01") ? dayMonth(d) : Number(d.slice(8))}</strong>
            </div>
          ))}
        </div>

        {pools.length > 0 && (
          <div className="lc-pools" role="rowgroup" style={{ height: pools.length * POOL, ...(cover === top ? { position: "sticky", top: HEAD } : {}) }}>
            {pools.map((pool, i) => (
              <div key={pool.id} role="row" aria-rowindex={i + 2} className="lc-pool" style={{ height: POOL }}>
                <div role="rowheader" aria-colindex={1} title={`${pool.name}: free villas each night`}>
                  <strong>{pool.name}</strong>
                  <small>free</small>
                </div>
                {dates.map((d) => {
                  const n = store.poolNight(pool.id, d);
                  return (
                    <div
                      key={d}
                      role="gridcell"
                      aria-colindex={daysBetween(start, d) + 2}
                      aria-label={n ? `${pool.name}, ${longDay(d)}: ${n.of ? `${poolText(n)} free. ` : ""}${poolHint(n)}` : undefined}
                      title={n ? poolHint(n) : undefined}
                      className={d < today ? "is-past" : undefined}
                      data-full={n && n.of > 0 && n.free.length === 0 ? "" : undefined}
                      style={{ left: SIDE + x(d) }}
                    >
                      {n && poolText(n)}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {groups.map((g, i) => (
          <div key={g.id} role="row" aria-rowindex={pools.length + g.before + i + 2} className="lc-group" style={{ top: top + layout.groupTop(i), height: GROUP }}>
            <div role="rowheader" aria-colindex={1}>
              <button type="button" className="lc-fold" aria-expanded={!g.folded} onClick={() => p.onFold(g.id)}>
                <span aria-hidden>▾</span>
                <strong>{g.name}</strong>
                <small>{plural(g.count, "villa")}</small>
              </button>
            </div>
          </div>
        ))}

        {villas.slice(r1, r2).map((v, i) => {
          const r = r1 + i;
          const stays = byVilla.get(v.id) ?? [];
          return (
            <div key={v.id} role="row" aria-rowindex={pools.length + r + 2 + groups.filter((g) => g.before <= r).length} className="lc-row" style={{ top: top + layout.top(r) }}>
              <div role="rowheader" aria-colindex={1} className="lc-villa">
                <strong title={v.name}>
                  <Dot ready={v.ready} />
                  {v.name}
                </strong>
                <span>
                  {groups.length === 0 && `${v.project} · `}
                  {v.bedrooms === 0 ? "studio" : `${v.bedrooms} bd`}
                </span>
              </div>
              {dates.map((d) => {
                const n = store.night(v.id, d);
                const stay = stayOn(stays, d);
                const isSelected = !!selected?.has(v.id) && selection!.from <= d && d < selection!.to;
                const active = r === row && d === focus.date;
                const flags = n?.flags ?? 0;
                const shut = !stay && (flags & (FLAG.closed | FLAG.closedByRule | FLAG.cleaning)) !== 0;
                return (
                  <div
                    key={d}
                    role="gridcell"
                    aria-colindex={daysBetween(start, d) + 2}
                    aria-selected={isSelected}
                    aria-label={cellLabel(v, d, n, stay)}
                    title={stay ? undefined : n?.why}
                    tabIndex={active ? 0 : -1}
                    className={`lc-cell${isSelected ? " is-selected" : ""}${shut ? " is-shut" : ""}${isWeekend(d) ? " is-weekend" : ""}${d < today ? " is-past" : ""}${d === today ? " is-today" : ""}`}
                    style={{ left: SIDE + x(d) }}
                    onFocus={() => (r !== row || d !== focus.date) && setFocus({ row: r, date: d })}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      const cell = { row: r, date: d };
                      setFocus(cell);
                      const from = e.shiftKey ? (anchor ?? focus) : cell;
                      setAnchor(from);
                      pointer.current = { clientX: e.clientX, clientY: e.clientY };
                      p.onSelect(rectangle(villas, from, cell));
                      setDrag({ kind: "select", from });
                    }}
                  >
                    {n ? !stay && <CellFace n={n} /> : <span className="lc-wait" />}
                  </div>
                );
              })}
              {stays
                .filter((s) => s.to >= firstDate && s.from <= lastDate)
                .map((s) => {
                  const held = drag?.kind === "stay" && drag.moved && drag.stay.id === s.id && drag.stay.kind === s.kind ? drag : null;
                  const channel = channelLabel(s);
                  const left = SIDE + x(s.from) + COL * 0.15 + (held?.how === "move" ? shift.days * COL : 0);
                  const width = Math.max(0.4, daysBetween(s.from, s.to) + (held?.how === "checkout" ? shift.days : 0)) * COL - 6;
                  return (
                    <div
                      key={`${s.kind}:${s.id}`}
                      aria-hidden // its cells say the same and open it by key
                      className={`lc-stay${held ? " is-held" : ""}${matches(s, p.filters) ? "" : " is-pale"}`}
                      data-kind={s.kind}
                      data-status={s.status}
                      data-channel={s.channelKey ?? undefined}
                      style={{ left, width, top: 8 + (held ? layout.top(Math.max(0, Math.min(villas.length - 1, r + shift.rows))) - layout.top(r) : 0) }}
                      title={`${s.label} · ${dayMonth(s.from)} to ${dayMonth(s.to)}${s.locked ? `\n${s.locked}` : ""}`}
                      onPointerDown={(e) => startStay(e, s, "move")}
                    >
                      <span className="lc-stay-text">
                        <strong>{s.label}</strong>
                        {channel && (
                          <small className="ch-label">
                            <ChannelMark channel={s.channelKey} name={channel} />
                            {channel}
                          </small>
                        )}
                      </span>
                      {s.kind === "booking" && p.canMove && !s.locked && !s.onlyVilla && (
                        <span className="lc-stretch" aria-hidden title="Drag to change the check-out" onPointerDown={(e) => startStay(e, s, "checkout")} />
                      )}
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
});

/** Ready, being cleaned or not, right now. */
export function Dot({ ready }: { ready?: ReadyDot | null }) {
  return ready ? <i className="lc-dot" data-ready={ready} role="img" aria-label={READY_DOT_LABEL[ready]} title={READY_DOT_LABEL[ready]} /> : null;
}

export function CellFace({ n }: { n: NonNullable<ReturnType<BoardStore["night"]>> }) {
  const shut = n.flags & (FLAG.closed | FLAG.closedByRule);
  return (
    <>
      <span className={`lc-price${n.flags & FLAG.typedPrice ? " is-typed" : ""}`}>{shut ? "Closed" : n.flags & FLAG.cleaning ? "Cleaning" : shortPrice(n.price)}</span>
      <span className="lc-notes">
        {n.minStay > 1 && <span className={n.flags & FLAG.typedMinStay ? "is-typed" : undefined}>{n.minStay}n</span>}
        {(n.flags & FLAG.noArrival) !== 0 && <span className="lc-mark">no in</span>}
        {(n.flags & FLAG.noDeparture) !== 0 && <span className="lc-mark">no out</span>}
      </span>
    </>
  );
}

export function cellLabel(v: BoardVilla, d: string, n: ReturnType<BoardStore["night"]>, stay: BoardStay | undefined): string {
  const head = `${v.name}, ${longDay(d)}`;
  if (stay) return `${head}: ${stay.label}${stay.channelName ? `, ${stay.channelName}` : ""}, ${dayMonth(stay.from)} to ${dayMonth(stay.to)}. Press Enter to open.`;
  if (!n) return `${head}: loading`;
  const price = n.price === null || !v.currency ? "no price" : money(n.price, v.currency);
  return [`${head}: ${price}`, `minimum ${plural(n.minStay, "night")}`, ...closureText(n.flags), n.why].join(". ");
}
