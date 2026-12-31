"use client";

import * as React from "react";
import { SavedViewsBar, ALL_VIEW_ID } from "@/components/crm/saved-views-bar";
import { freeVillasAction, undoCalendarChangeAction } from "@/features/calendar/actions";
import type { BoardData, BoardStay } from "@/features/calendar/board-types";
import { READY_DOT_LABEL, type ReadyDot } from "@/features/readiness/lifecycle";
import type { UndoOffer } from "@/features/calendar/changes";
import type { FilterCondition } from "@/features/crm/saved-views/filter-types";
import type { SavedViewListItem } from "@/features/crm/saved-views/services";
import { BoardGrid, type GridHandle } from "./board-grid";
import { BoardPhone } from "./board-phone";
import { addDaysIso, filterVillas, groupVillas, NO_FILTERS, plural, staysByVilla, type Filters, type Selection } from "./board-math";
import { MoveModal } from "./move-modal";
import { NightsPanel } from "./nights-panel";
import { StayPanel, type MoveTarget } from "./stay-panel";
import { useBoard } from "./use-board";

const STATUSES = [
  ["confirmed", "Confirmed"],
  ["tentative", "Not confirmed"],
  ["inquiry", "Inquiry"],
  ["checked_in", "Guest in the villa"],
  ["conflict", "Double booking"],
] as const;

const PHONE = "(max-width: 767px)";
function usePhone(guess: boolean) {
  return React.useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(PHONE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(PHONE).matches,
    () => guess,
  );
}

const FOLDED_KEY = "calendar.folded";
const DOTS: ReadyDot[] = ["ready", "cleaning", "not_ready", "guest"];

type Free = { from: string; to: string };

export function CalendarBoard({
  initial,
  views,
  lastUndo,
  phoneGuess,
  channels,
  can,
}: {
  initial: BoardData;
  views: SavedViewListItem[];
  lastUndo: UndoOffer | null;
  phoneGuess: boolean;
  channels: Array<{ key: string; name: string }>;
  can: { price: boolean; block: boolean; book: boolean };
}) {
  const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
  const [free, setFree] = React.useState<Free>({ from: "", to: "" });
  const [freeIds, setFreeIds] = React.useState<ReadonlySet<string> | null>(null);
  const [showFilters, setShowFilters] = React.useState(false);
  const [view, setView] = React.useState(ALL_VIEW_ID);
  const board = useBoard(initial, filters.channel);
  const { store, start, end, totalDays, need, reload } = board;
  const [selection, setSelection] = React.useState<Selection | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [openStay, setOpenStay] = React.useState<BoardStay | null>(null);
  const [move, setMove] = React.useState<{ stay: BoardStay; to: MoveTarget } | null>(null);
  const [undo, setUndo] = React.useState(lastUndo);
  const [note, setNote] = React.useState<{ text: string; bad?: boolean } | null>(null);
  const [undoing, startUndo] = React.useTransition();
  const grid = React.useRef<GridHandle>(null);
  const phone = usePhone(phoneGuess);

  const byVilla = React.useMemo(() => staysByVilla(store.stays), [store]);
  const shown = React.useMemo(() => filterVillas(store.villas, store.stays, filters, freeIds), [store, filters, freeIds]);
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(new Set());
  // Folded projects stay folded on this device.
  React.useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
      if (Array.isArray(saved) && saved.length > 0) setFolded(new Set(saved.map(String)));
    } catch {
      // Nothing saved, or storage is closed: everything is unfolded.
    }
  }, []);
  const { rows, groups } = React.useMemo(() => groupVillas(shown, folded), [shown, folded]);
  const pools = React.useMemo(() => store.pools.filter((p) => shown.some((v) => p.villaIds.includes(v.id))), [store, shown]);
  const fold = (projectId: string) => {
    const next = new Set(folded);
    if (!next.delete(projectId)) next.add(projectId);
    setFolded(next);
    setSelection(null);
    setEditing(false);
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
    } catch {
      // It still folds until the page is closed.
    }
  };
  const tracked = store.villas.some((v) => v.ready);
  const projects = React.useMemo(() => [...new Map(store.villas.map((v) => [v.projectId, v.project]))], [store]);

  const set = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setView(ALL_VIEW_ID);
    setSelection(null);
  };

  const findFree = React.useCallback(async (range: Free) => {
    setFree(range);
    if (!range.from || !range.to || range.from >= range.to) return setFreeIds(null);
    const res = await freeVillasAction(range).catch(() => null);
    if (res?.ok) setFreeIds(new Set(res.villaIds));
    else setNote({ text: res ? res.error : "Free villas could not be found. Try again.", bad: true });
  }, []);

  const selectView = (v: SavedViewListItem | null) => {
    setView(v?.id ?? ALL_VIEW_ID);
    setSelection(null);
    const value = (field: string) => v?.conditions.find((c) => c.field === field)?.values[0] ?? "";
    setFilters({ text: value("text"), project: value("project"), bedrooms: value("bedrooms"), channel: value("channel"), status: value("status") });
    void findFree({ from: value("freeFrom"), to: value("freeTo") });
  };
  const conditions: FilterCondition[] = Object.entries({ ...filters, freeFrom: free.from, freeTo: free.to })
    .filter(([, v]) => v)
    .map(([field, v]) => ({ field, op: "is", values: [v] }));

  const saved = (offer: UndoOffer, text: string) => {
    setUndo(offer);
    setNote({ text });
    setSelection(null);
    setEditing(false);
    setOpenStay(null);
    void reload();
  };
  const runUndo = React.useCallback(
    () =>
      startUndo(async () => {
        if (!undo) return;
        const res = await undoCalendarChangeAction({ id: undo.id }).catch(() => ({ ok: false as const, error: "Undo did not work. Check your connection and try again." }));
        if (res.ok) {
          setUndo(res.next);
          setNote({ text: `Undone. ${res.summary}` });
          await reload();
        } else setNote({ text: res.error, bad: true });
      }),
    [undo, reload],
  );
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select");
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !typing && undo && !undoing) {
        e.preventDefault();
        runUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, undoing, runUndo]);

  const open = React.useCallback((s: BoardStay) => {
    setSelection(null);
    setEditing(false);
    setOpenStay(s);
  }, []);
  const select = React.useCallback((s: Selection | null) => {
    setOpenStay(null);
    setSelection(s);
    if (!s) setEditing(false);
  }, []);

  const closePanel = () => {
    select(null);
    grid.current?.focus();
  };
  const filtered = conditions.length > 0;
  return (
    <div className="lc">
      <div className="lc-tools">
        <input className="input lc-search" type="search" placeholder="Find a villa" aria-label="Find a villa" value={filters.text} onChange={(e) => set({ text: e.target.value })} />
        <button type="button" className="btn btn-secondary btn-sm" aria-expanded={showFilters} aria-controls="lc-filters" onClick={() => setShowFilters(!showFilters)}>
          Filters{filtered ? ` (${conditions.length})` : ""}
        </button>
        {showFilters && (
          <div id="lc-filters" className="lc-filters">
            <Pick label="Complex" value={filters.project} onChange={(project) => set({ project })} options={projects} />
            <Pick label="Bedrooms" value={filters.bedrooms} onChange={(bedrooms) => set({ bedrooms })} options={[["1", "1"], ["2", "2"], ["3", "3"], ["4", "4 and more"]]} />
            <Pick label="Channel" value={filters.channel} onChange={(channel) => set({ channel })} options={channels.map((c) => [c.key, c.name])} />
            <Pick label="Booking status" value={filters.status} onChange={(status) => set({ status })} options={STATUSES} />
            <label className="lc-field">
              <span>Free from</span>
              <input type="date" className="input" min={initial.today} value={free.from} onChange={(e) => void findFree({ ...free, from: e.target.value })} />
            </label>
            <label className="lc-field">
              <span>Free until</span>
              <input type="date" className="input" min={free.from || initial.today} value={free.to} onChange={(e) => void findFree({ ...free, to: e.target.value })} />
            </label>
            {filtered && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => selectView(null)}>
                Clear filters
              </button>
            )}
          </div>
        )}
        <SavedViewsBar entity="calendar" views={views} activeViewId={view} conditions={conditions} canManage={can.book} onSelectView={selectView} />
        {!phone && (
          <div className="lc-jump">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => grid.current?.goTo(initial.today)}>
              Today
            </button>
            <label className="lc-goto">
              <span>Go to date</span>
              <input type="date" className="input" min={start} max={addDaysIso(end, -1)} onChange={(e) => e.target.value && grid.current?.goTo(e.target.value)} />
            </label>
          </div>
        )}
      </div>

      <div className="lc-bar" aria-live="polite">
        <span>
          {filters.channel ? `Prices as sent to ${channels.find((c) => c.key === filters.channel)?.name ?? "the channel"}.` : "Prices for direct bookings."}{" "}
          {tracked && (
            <span className="lc-legend">
              {DOTS.map((d) => (
                <span key={d}>
                  <i className="lc-dot" data-ready={d} aria-hidden />
                  {READY_DOT_LABEL[d]}
                </span>
              ))}
            </span>
          )}{" "}
          {board.loading && "Loading…"}
          {note && <strong className={note.bad ? "text-danger" : undefined}>{note.text}</strong>}
        </span>
        {undo && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={runUndo} disabled={undoing} title={undo.summary}>
            {undoing ? "Undoing…" : "Undo"}
            <span className="lc-undo-what">: {undo.summary}</span>
          </button>
        )}
      </div>
      {board.error && (
        <p role="alert" className="text-danger text-[13px]">
          {board.error}{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void reload()}>
            Try again
          </button>
        </p>
      )}

      {shown.length === 0 ? (
        <div className="lc-empty">
          <p>{filtered ? "No villa fits these filters." : "No villas yet. Add a villa and it appears here."}</p>
          {filtered && (
            <button type="button" className="btn btn-secondary" onClick={() => selectView(null)}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div
          className="lc-main"
          onKeyDown={(e) => {
            if (e.key === "Escape" && (e.target as HTMLElement).closest(".lc-panel")) closePanel();
          }}
        >
          {phone ? (
            <BoardPhone {...{ store, byVilla, start, end, filters, selection, groups, pools }} onFold={fold} villas={rows} today={initial.today} onNeed={need} onSelect={select} onOpenStay={open} />
          ) : (
            <BoardGrid
              ref={grid}
              {...{ store, byVilla, start, totalDays, filters, selection, groups, pools }}
              onFold={fold}
              villas={rows}
              today={initial.today}
              canMove={can.book}
              onNeed={need}
              onSelect={select}
              onSelected={() => setEditing(true)}
              onOpenStay={open}
              onDrop={(stay, to) => setMove({ stay, to })}
              onRefuse={(text) => setNote({ text, bad: true })}
            />
          )}
          {phone && selection && !editing && (
            <div className="lc-chosen">
              <span>{plural(selection.villaIds.length, "villa")} chosen. Tap the last night or more villas.</span>
              <button type="button" className="btn btn-secondary" onClick={() => select(null)}>
                Clear
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setEditing(true)}>
                Edit
              </button>
            </div>
          )}
          {selection && editing && (
            <NightsPanel
              selection={selection}
              villas={store.villas}
              shown={shown}
              today={initial.today}
              canPrice={can.price}
              canBlock={can.block}
              canBook={can.book}
              onChangeSelection={setSelection}
              onSaved={saved}
              onStale={() => void reload()}
              onClose={closePanel}
            />
          )}
          {openStay && (
            <StayPanel
              key={`${openStay.id}:${openStay.from}:${openStay.to}:${openStay.villaId}`}
              stay={openStay}
              villas={store.villas}
              today={initial.today}
              canMove={can.book}
              canBlock={can.block}
              onMove={(to) => setMove({ stay: openStay, to })}
              onSaved={saved}
              onChanged={(text) => {
                setOpenStay(null);
                setNote({ text });
                void reload();
              }}
              onClose={closePanel}
            />
          )}
        </div>
      )}
      {move && (
        <MoveModal
          stay={move.stay}
          to={move.to}
          onClose={() => setMove(null)}
          onMoved={(text) => {
            setMove(null);
            setOpenStay(null);
            setNote({ text });
            void reload();
          }}
        />
      )}
    </div>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: ReadonlyArray<readonly [string, string]> }) {
  return (
    <label className="lc-field">
      <span>{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
