"use client";

import { humanize } from "@/lib/display";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Check, EyeOff, Lock, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { inputCls } from "@/components/admin/form-shell";
import {
  DEAL_STAGE_LABEL,
  addBusinessDays,
  describeCountdown,
  type DealItem,
  type DealRoom,
  type DealStage,
  type DealStageView,
} from "@/lib/development/sales/deal-room-pure";
import {
  addDealCustomItemAction,
  setDealItemDetailsAction,
  setDealItemHiddenAction,
  toggleDealItemAction,
} from "@/lib/development/server/sales/deal-room-actions";
import { formatDate } from "@/lib/utils";

type Tone = "ok" | "warn" | "danger" | "gold" | "info" | "amber" | "soft";

const STAGE_TONE: Record<DealStageView["status"], Tone> = {
  done: "ok",
  active: "gold",
  waiting: "soft",
  not_applicable: "soft",
};
const STAGE_STATUS_LABEL: Record<DealStageView["status"], string> = {
  done: "Done",
  active: "In progress",
  waiting: "Waiting",
  not_applicable: "No instalments",
};

function countdownTone(date: string, today: string, left: number | null): Tone {
  if (date < today) return "danger";
  if (left !== null && left <= 3) return "warn";
  return "soft";
}

export function DealRoomPanel({
  contractGroupId,
  room,
  today,
  closedDays,
  canEdit,
}: {
  contractGroupId: string;
  room: DealRoom;
  today: string;
  closedDays: string[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<DealStage | null>(room.current === "closed" ? null : room.current);
  const closed = new Set(closedDays);
  const editable = canEdit && !room.cancelled;

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      router.refresh();
    });
  };

  const pct = room.total ? Math.round((room.done / room.total) * 100) : 0;

  return (
    <section id="deal-room" className="card px-5 md:px-6 py-5 flex flex-col gap-5 scroll-mt-20">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">Deal room</span>
          <span className="text-sm text-ink-2">
            {room.cancelled
              ? "This deal is cancelled — the checklist is read-only."
              : room.current === "closed"
                ? "Every step is done."
                : <>Now: <strong className="text-ink">{DEAL_STAGE_LABEL[room.current]}</strong> · {room.done}/{room.total} steps</>}
          </span>
        </div>
        <div className="flex items-center gap-3 min-w-[180px]">
          <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden" aria-hidden>
            <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
          <span className="font-mono text-xs text-ink-3 tabular-nums">{pct}%</span>
        </div>
      </div>

      {/* Stepper */}
      <ol className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {room.stages.map((s, i) => (
          <li key={s.key}>
            <button
              type="button"
              onClick={() => setOpen(open === s.key ? null : s.key)}
              aria-expanded={open === s.key}
              className={`w-full text-left rounded-md border px-3 py-2.5 transition-colors ${
                open === s.key ? "border-accent bg-muted/40" : "border-line-soft hover:border-ink/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-ink-3">{i + 1}</span>
                <HandoffBadge tone={STAGE_TONE[s.status]}>{STAGE_STATUS_LABEL[s.status]}</HandoffBadge>
              </div>
              <div className="text-[13px] font-medium text-ink mt-1.5 leading-snug">{s.label}</div>
              <div className="text-[11px] text-ink-3 mt-0.5">
                {s.status === "not_applicable" ? "—" : `${s.done}/${s.total}`}
                {s.status === "waiting" && s.waitingOn ? ` · after ${s.waitingOn.toLowerCase()}` : ""}
              </div>
            </button>
          </li>
        ))}
      </ol>

      {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}

      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="flex flex-col gap-4">
          {room.stages
            .filter((s) => open === null || s.key === open)
            .map((s) => (
              <StageBlock
                key={s.key}
                stage={s}
                today={today}
                closed={closed}
                editable={editable}
                pending={pending}
                onToggle={(it, done) => run(() => toggleDealItemAction({ contractGroupId, itemKey: it.key, done }))}
                onDue={(it, dueDate) => run(() => setDealItemDetailsAction({ contractGroupId, itemKey: it.key, dueDate }))}
                onNote={(it, note) => run(() => setDealItemDetailsAction({ contractGroupId, itemKey: it.key, dueDate: it.dueDate, note }))}
                onHide={(key, hidden) => run(() => setDealItemHiddenAction({ contractGroupId, itemKey: key, hidden }))}
                onAdd={(label, dueDate) => run(() => addDealCustomItemAction({ contractGroupId, stage: s.key, label, dueDate }))}
              />
            ))}
        </div>

        <aside className="flex flex-col gap-2">
          <span className="label flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" strokeWidth={1.75} /> Key dates
          </span>
          {room.keyDates.length === 0 ? (
            <p className="text-[12px] text-ink-3 leading-snug">
              No open dates. Instalment due dates appear here automatically; add a due date to any step to track it.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {room.keyDates.slice(0, 8).map((k, i) => (
                <li key={`${k.label}-${i}`} className="rounded-md border border-line-soft px-3 py-2">
                  <div className="text-[12px] text-ink leading-snug">{k.label}</div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="font-mono text-[11px] text-ink-3">{formatDate(k.date, "short")}</span>
                    <HandoffBadge tone={countdownTone(k.date, today, k.bizDaysLeft)}>
                      {describeCountdown(k.date, today, k.bizDaysLeft)}
                    </HandoffBadge>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-ink-3 leading-snug mt-1">
            Business days skip weekends, Indonesian national holidays &amp; cuti bersama
            {closedDays.length ? ` and ${closedDays.length} company closed day${closedDays.length === 1 ? "" : "s"}` : ""}.
            {room.calendarApproximate ? " Dates after 2027 count weekends only." : ""}
          </p>
        </aside>
      </div>
    </section>
  );
}

function StageBlock({
  stage,
  today,
  closed,
  editable,
  pending,
  onToggle,
  onDue,
  onNote,
  onHide,
  onAdd,
}: {
  stage: DealStageView;
  today: string;
  closed: ReadonlySet<string>;
  editable: boolean;
  pending: boolean;
  onToggle: (it: DealItem, done: boolean) => void;
  onDue: (it: DealItem, dueDate: string | null) => void;
  onNote: (it: DealItem, note: string) => void;
  onHide: (key: string, hidden: boolean) => void;
  onAdd: (label: string, dueDate: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [due, setDue] = useState("");

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-ink">{stage.label}</span>
        {stage.status === "waiting" && stage.waitingOn ? (
          <span className="text-[11px] text-ink-3">Gate: finish {stage.waitingOn.toLowerCase()} first</span>
        ) : null}
      </div>
      {stage.status === "not_applicable" ? (
        <p className="text-[12px] text-ink-3">This contract has no instalment schedule.</p>
      ) : null}
      <ul className="flex flex-col divide-y divide-line-soft rounded-md border border-line-soft">
        {stage.items.map((it) => (
          <ItemRow
            key={it.key}
            item={it}
            today={today}
            closed={closed}
            editable={editable}
            pending={pending}
            onToggle={onToggle}
            onDue={onDue}
            onNote={onNote}
            onHide={onHide}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {stage.hidden.map((h) => (
          <button
            key={h.key}
            type="button"
            disabled={!editable || pending}
            onClick={() => onHide(h.key, false)}
            className="text-[11px] text-ink-3 inline-flex items-center gap-1 hover:text-ink disabled:opacity-50"
            title="Bring this step back"
          >
            <RotateCcw className="w-3 h-3" strokeWidth={1.75} /> {h.label}
          </button>
        ))}
        {editable && !adding ? (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="text-[12px] text-ink inline-flex items-center gap-1 underline-offset-2 hover:underline"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} /> Add step
          </button>
        ) : null}
      </div>
      {adding ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${inputCls} flex-1 min-w-[200px]`}
            placeholder="e.g. Bank transfer proof from buyer's bank"
            value={label}
            maxLength={160}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input type="date" className={`${inputCls} w-[160px]`} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
          <Button
            size="sm"
            disabled={pending || label.trim().length < 2}
            onClick={() => {
              onAdd(label.trim(), due || null);
              setLabel("");
              setDue("");
              setAdding(false);
            }}
          >
            Add
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
            Cancel
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ItemRow({
  item: it,
  today,
  closed,
  editable,
  pending,
  onToggle,
  onDue,
  onNote,
  onHide,
}: {
  item: DealItem;
  today: string;
  closed: ReadonlySet<string>;
  editable: boolean;
  pending: boolean;
  onToggle: (it: DealItem, done: boolean) => void;
  onDue: (it: DealItem, dueDate: string | null) => void;
  onNote: (it: DealItem, note: string) => void;
  onHide: (key: string, hidden: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(it.note ?? "");
  const manual = it.kind !== "auto";
  const canTick = editable && manual && !it.lockedReason;

  return (
    <li className="px-3 py-2.5 flex flex-col gap-1.5">
      <div className="flex items-start gap-3">
        {manual ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={it.done}
            aria-label={it.label}
            disabled={!canTick && !(editable && it.done) || pending}
            onClick={() => onToggle(it, !it.done)}
            className={`mt-0.5 w-[18px] h-[18px] shrink-0 rounded border flex items-center justify-center transition-colors ${
              it.done ? "bg-accent border-accent text-ink-inverse" : "border-line-strong bg-surface"
            } disabled:opacity-50`}
          >
            {it.done ? <Check className="w-3 h-3" strokeWidth={2.5} /> : it.lockedReason ? <Lock className="w-2.5 h-2.5 text-ink-3" strokeWidth={2} /> : null}
          </button>
        ) : (
          <span
            className={`mt-0.5 w-[18px] h-[18px] shrink-0 rounded-full border flex items-center justify-center ${
              it.done ? "bg-ok border-ok text-white" : "border-line-strong border-dashed"
            }`}
            title="Updated automatically from the contract"
          >
            {it.done ? <Check className="w-3 h-3" strokeWidth={2.5} /> : null}
          </span>
        )}
        <div className="flex-1 min-w-0">
          <div className={`text-[13px] leading-snug ${it.done ? "text-ink-3 line-through decoration-ink-3/40" : "text-ink"}`}>
            {it.label}
            {!manual ? <span className="ml-2 text-[10px] uppercase tracking-wide text-ink-3 no-underline">auto</span> : null}
          </div>
          {it.lockedReason && !it.done ? <div className="text-[11px] text-ink-3 mt-0.5">{humanize(it.lockedReason)}</div> : null}
          {it.done && it.doneAt ? (
            <div className="text-[11px] text-ink-3 mt-0.5 font-mono">done {formatDate(it.doneAt, "short")}</div>
          ) : null}
          {it.note && !editing ? <div className="text-[12px] text-ink-2 mt-1 whitespace-pre-line">{it.note}</div> : null}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {it.dueDate && !it.done ? (
            <HandoffBadge tone={countdownTone(it.dueDate, today, it.bizDaysLeft)}>
              {describeCountdown(it.dueDate, today, it.bizDaysLeft ?? 0)}
            </HandoffBadge>
          ) : null}
          {editable && manual ? (
            <button type="button" className="text-[11px] text-ink-3 hover:text-ink" onClick={() => setEditing((v) => !v)}>
              {editing ? "Close" : "Edit"}
            </button>
          ) : null}
        </div>
      </div>
      {editing ? (
        <div className="flex flex-col gap-2 pl-[30px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-ink-3">Due</span>
            <input
              type="date"
              className={`${inputCls} w-[160px]`}
              defaultValue={it.dueDate ?? ""}
              onChange={(e) => onDue(it, e.target.value || null)}
              aria-label="Due date"
            />
            {[5, 10, 20].map((n) => (
              <button
                key={n}
                type="button"
                disabled={pending}
                className="text-[11px] rounded-full border border-line-soft px-2 py-0.5 text-ink-2 hover:border-ink"
                onClick={() => onDue(it, addBusinessDays(today, n, closed))}
              >
                +{n} business days
              </button>
            ))}
            {it.dueDate ? (
              <button type="button" className="text-[11px] text-ink-3 hover:text-ink" onClick={() => onDue(it, null)}>
                Clear
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <textarea
              className={`${inputCls} flex-1 min-w-[200px] min-h-[60px]`}
              placeholder="Note (e.g. notary name, appointment place)"
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex flex-col gap-1.5">
              <Button size="sm" variant="secondary" disabled={pending} onClick={() => onNote(it, note)}>
                Save note
              </Button>
              <button
                type="button"
                className="text-[11px] text-ink-3 hover:text-danger inline-flex items-center gap-1"
                disabled={pending}
                onClick={() => onHide(it.key, true)}
              >
                <EyeOff className="w-3 h-3" strokeWidth={1.75} /> {it.kind === "custom" ? "Remove" : "Not needed"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}
