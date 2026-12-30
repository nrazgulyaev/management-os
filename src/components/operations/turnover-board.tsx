"use client";

/**
 * TurnoverBoard: four columns, To do / In progress / To check / Done. A card
 * moves by dragging it onto a column or another card, or with its button,
 * which also works on a phone.
 *
 * Compact variant (`compact`) keeps the 4 columns visually but
 * limits each to 4 visible cards with a "+ N more" footer.
 */

import * as React from "react";
import Link from "next/link";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  closestCorners,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

export type TurnoverStatus = "todo" | "in-progress" | "inspection" | "done";

export interface TurnoverCard {
  id: string;
  villaCode: string;
  photo?: string;
  /** Property-standard checkout time (house default; bookings carry dates only). */
  guestCheckOut: string;
  /** Property-standard check-in time, present only when a same-day arrival exists. */
  guestCheckIn?: string;
  status: TurnoverStatus;
  assignee?: { id: string; name: string } | null;
  /** What the cleaner did and sent. Absent = there is no cleaning task yet. */
  work?: { href: string; words: string; time: string | null; done: number; silent: boolean; photos: number; look: string[]; note: string | null };
  /** Optional priority hint ("late", "deep clean"). */
  badge?: string;
}

/** A cleaner option for the per-card assignment picker (+ today's load). */
export interface CleanerOption {
  id: string;
  name: string;
  currentLoad: number;
}

export interface TurnoverBoardProps {
  turnovers: TurnoverCard[];
  compact?: boolean;
  onMove?: (id: string, status: TurnoverStatus) => void;
  /** Cleaner roster for the per-card assignment picker. When omitted the
   * picker is hidden (read-only board). */
  cleaners?: CleanerOption[];
  /** Persist a manual cleaner assignment. `assigneeId` null = unassign. */
  onAssign?: (id: string, assigneeId: string | null) => void;
  className?: string;
}

const COLUMNS: { id: TurnoverStatus; label: string }[] = [
  { id: "todo", label: "To do" },
  { id: "in-progress", label: "In progress" },
  { id: "inspection", label: "To check" },
  { id: "done", label: "Done" },
];

export function TurnoverBoard({
  turnovers,
  compact,
  onMove,
  cleaners,
  onAssign,
  className,
}: TurnoverBoardProps) {
  const [items, setItems] = React.useState(turnovers);
  React.useEffect(() => setItems(turnovers), [turnovers]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  /** Puts a card into a column, before `beforeId` or at the end. */
  function move(id: string, status: TurnoverStatus, beforeId?: string) {
    const card = items.find((x) => x.id === id);
    if (!card || beforeId === id) return;
    const rest = items.filter((x) => x.id !== id);
    const at = beforeId ? rest.findIndex((x) => x.id === beforeId) : rest.length;
    setItems([...rest.slice(0, at), { ...card, status }, ...rest.slice(at)]);
    if (card.status !== status) onMove?.(id, status);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over) return;
    const column = COLUMNS.find((c) => c.id === over.id);
    const target = items.find((x) => x.id === over.id);
    if (column) move(String(active.id), column.id);
    else if (target) move(String(active.id), target.status, target.id);
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
      <div className={`turnover-board${compact ? " compact" : ""}${className ? ` ${className}` : ""}`}>
        {COLUMNS.map((col) => {
          const cards = items.filter((x) => x.status === col.id);
          const shown = compact ? cards.slice(0, 4) : cards;
          const overflow = cards.length - shown.length;
          return (
            <Column id={col.id} key={col.id}>
              <div className="tb-col-head">
                <span className="tb-col-label">{col.label}</span>
                <span className="tb-col-count mono">{cards.length}</span>
              </div>
              <SortableContext items={shown.map((c) => c.id)} strategy={verticalListSortingStrategy}>
                <div className="tb-col-body">
                  {shown.map((c) => (
                    <SortableTurnoverCard
                      key={c.id}
                      card={c}
                      cleaners={cleaners}
                      onAssign={onAssign}
                      onNext={onMove ? move : undefined}
                    />
                  ))}
                  {cards.length === 0 && <p className="tb-none">{col.id === "done" ? "Nothing finished yet" : "Empty"}</p>}
                  {overflow > 0 && <div className="tb-overflow mono">+{overflow} more</div>}
                </div>
              </SortableContext>
            </Column>
          );
        })}
      </div>
    </DndContext>
  );
}

function Column({ id, children }: { id: TurnoverStatus; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef} className="tb-col" data-status={id} data-over={isOver ? "" : undefined}>
      {children}
    </div>
  );
}

const NEXT: Partial<Record<TurnoverStatus, { to: TurnoverStatus; label: string }>> = {
  todo: { to: "in-progress", label: "Start" },
  "in-progress": { to: "inspection", label: "Ready to check" },
  inspection: { to: "done", label: "Mark done" },
};

function SortableTurnoverCard({
  card,
  cleaners,
  onAssign,
  onNext,
}: {
  card: TurnoverCard;
  cleaners?: CleanerOption[];
  onAssign?: (id: string, assigneeId: string | null) => void;
  onNext?: (id: string, status: TurnoverStatus) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.id });
  const next = NEXT[card.status];
  // Opening the list or pressing a button must not start a drag.
  const still = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation() };
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      className="tb-card"
      {...attributes}
      {...listeners}
    >
      <div className="shot" style={card.photo ? { backgroundImage: `url(${JSON.stringify(card.photo)})` } : undefined}>
        {card.badge && <span className="tag">{card.badge === "Same-day" ? "New guest today" : card.badge}</span>}
        <b>{card.villaCode}</b>
      </div>
      {/* House times from the turnover policy: bookings carry dates only. */}
      <p className="window">
        Free from {card.guestCheckOut}
        {card.guestCheckIn && <>, ready by {card.guestCheckIn}</>}
      </p>
      {cleaners && onAssign ? (
        <div {...still}>
          <select
            className="desk-pick"
            aria-label={`Cleaner for ${card.villaCode}`}
            data-empty={card.assignee ? undefined : ""}
            value={card.assignee?.id ?? ""}
            onChange={(e) => onAssign(card.id, e.target.value === "" ? null : e.target.value)}
          >
            <option value="">Nobody yet</option>
            {card.assignee && !cleaners.some((c) => c.id === card.assignee!.id) && <option value={card.assignee.id}>{card.assignee.name}</option>}
            {cleaners.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.currentLoad})
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="window">{card.assignee?.name ?? "Nobody yet"}</p>
      )}
      {card.work && (
        <div className="done-so-far" {...still}>
          <p data-tone={card.work.silent ? "hot" : undefined}>
            {card.work.words}
            {card.work.time && <time>{card.work.time}</time>}
          </p>
          <i className="steps" aria-hidden>
            {[1, 2, 3, 4].map((n) => (
              <u key={n} data-on={n <= card.work!.done ? "" : undefined} />
            ))}
          </i>
          {card.work.look.map((x) => (
            <p key={x} className="look">
              {x}
            </p>
          ))}
          {card.work.note && <blockquote>{card.work.note}</blockquote>}
          <Link href={card.work.href}>{card.work.photos > 0 ? `${card.work.photos} ${card.work.photos === 1 ? "photo" : "photos"} and the checklist` : "Open the checklist"}</Link>
        </div>
      )}
      {next && onNext && (
        <div {...still}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNext(card.id, next.to)}>
            {next.label}
          </button>
        </div>
      )}
    </div>
  );
}
