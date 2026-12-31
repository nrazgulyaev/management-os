"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { cleanerChoicesAction, giveCleaningAction, moveCleaningAction, orderCleaningAction, planDayAction, type CleaningResult, type FitChoice } from "@/features/operations/cleaning-actions";
import { hhmm, minutesWords } from "./words";

const FAILED = "That did not work. Check the connection and try again.";

/** Runs one action, says what came of it and reads the page again. */
function useAction() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<CleaningResult>, after?: () => void) =>
    start(async () => {
      setSaid(null);
      try {
        const r = await fn();
        setSaid({ ok: r.ok, text: r.ok ? r.message : r.error });
        if (r.ok) {
          after?.();
          router.refresh();
        }
      } catch {
        setSaid({ ok: false, text: FAILED });
      }
    });
  return { pending, said, run };
}

function Said({ said }: { said: { ok: boolean; text: string } | null }) {
  return (
    <span className="cl-said" role="status" data-bad={said && !said.ok ? "" : undefined}>
      {said?.text}
    </span>
  );
}

const cls = (primary: boolean) => `btn ${primary ? "btn-primary" : "btn-secondary"}`;

/** Gives out everything the plan suggests for the day. */
export function PlanDayButton({ day, label = "Give out the tasks", primary = true }: { day: string; label?: string; primary?: boolean }) {
  const { pending, said, run } = useAction();
  return (
    <span className="cl-act">
      <button type="button" className={cls(primary)} disabled={pending} onClick={() => run(() => planDayAction({ day }))}>
        {pending ? "Planning…" : label}
      </button>
      <Said said={said} />
    </span>
  );
}

/** Makes the missing cleaning of one departure. */
export function PlanCleaningButton({ villaId, bookingId, day }: { villaId: string; bookingId?: string; day: string }) {
  const { pending, said, run } = useAction();
  return (
    <span className="cl-act">
      <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => orderCleaningAction({ villaId, bookingId, day }))}>
        {pending ? "Planning…" : "Plan the cleaning"}
      </button>
      <Said said={said} />
    </span>
  );
}

/** One tap: the villa goes to the person the plan named. */
export function GiveButton({ taskId, cleanerId, name }: { taskId: string; cleanerId: string; name: string }) {
  const { pending, said, run } = useAction();
  return (
    <span className="cl-act">
      <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => giveCleaningAction({ taskId, cleanerId, first: false }))}>
        {pending ? "Saving…" : `Give to ${name}`}
      </button>
      <Said said={said} />
    </span>
  );
}

/** Nobody has room today: the cleaning goes to the first day somebody does. */
export function MoveCleaningButton({ taskId, label = "Move to a free day" }: { taskId: string; label?: string }) {
  const { pending, said, run } = useAction();
  return (
    <span className="cl-act">
      <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => moveCleaningAction({ taskId }))}>
        {pending ? "Looking for a day…" : label}
      </button>
      <Said said={said} />
    </span>
  );
}

/** Who can clean this villa: everybody's day is checked before the choice. */
export function CleanerPicker({ taskId, villa, current, className = "btn btn-secondary", label }: { taskId: string; villa: string; current?: string | null; className?: string; label?: string }) {
  const [open, setOpen] = React.useState(false);
  const [state, setState] = React.useState<{ choices: FitChoice[]; current: string | null } | { error: string } | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const { pending, said, run } = useAction();

  async function show() {
    setOpen(true);
    setState(null);
    try {
      const r = await cleanerChoicesAction({ taskId });
      if (!r.ok) return setState({ error: r.error });
      setState({ choices: r.choices, current: r.current });
      setPicked(r.choices[0]?.cleanerId ?? null);
    } catch {
      setState({ error: FAILED });
    }
  }

  const choices = state && "choices" in state ? state.choices : [];
  const pick = choices.find((c) => c.cleanerId === picked);
  const give = (first: boolean) => pick && run(() => giveCleaningAction({ taskId, cleanerId: pick.cleanerId, first }), () => setOpen(false));
  const sooner = pick ? pick.first.start < pick.start : false;

  return (
    <>
      <button type="button" className={className} onClick={show} aria-haspopup="dialog">
        {label ?? (current ? "Change cleaner" : "Choose a cleaner")}
      </button>
      <Modal open={open} onOpenChange={setOpen} size="md" ariaLabel={`Who cleans ${villa}`} className="cl-modal">
        <ModalHeader title={`Who cleans ${villa}?`} description="The day of every cleaner is already checked. The best choice is first." onClose={() => setOpen(false)} />
        <ModalBody>
          {!state && <p className="cl-wait">Checking who is free…</p>}
          {state && "error" in state && <p className="cl-wait">{state.error}</p>}
          {state && "choices" in state && choices.length === 0 && <p className="cl-wait">Nobody on the team has the role Housekeeper yet.</p>}
          <div className="cl-people" role="radiogroup" aria-label="Cleaner">
            {choices.map((c, i) => (
              <label key={c.cleanerId} data-verdict={c.verdict} data-on={c.cleanerId === picked ? "" : undefined}>
                <input type="radio" name={`cleaner-${taskId}`} checked={c.cleanerId === picked} onChange={() => setPicked(c.cleanerId)} />
                <span className="name">
                  <b>{c.name}</b>
                  <small>{c.cleanerId === (state as { current: string | null }).current ? "has it now" : i === 0 && c.verdict === "free" ? "best choice" : ""}</small>
                </span>
                <span className="fit">{verdict(c)}</span>
                <span className="day" aria-hidden>
                  <u style={{ width: `${Math.min(100, (c.minutes / c.dayMinutes) * 100)}%` }} />
                </span>
                <span className="load">{c.villas === 0 ? "nothing else that day" : `${c.villas} other ${c.villas === 1 ? "villa" : "villas"}, ${minutesWords(c.minutes)}`}</span>
              </label>
            ))}
          </div>
          {pick && sooner && (
            <div className="cl-first">
              <b>{`If it cannot wait: ${pick.name} starts here at ${hhmm(pick.first.start)}`}</b>
              <p>
                {pick.first.moved.length === 0
                  ? "Nothing else moves."
                  : pick.first.moved
                      .map((m, i) => `${pick.movedVillas[i]} moves from ${hhmm(m.from)} to ${hhmm(m.to)}${m.late > 0 ? ` and will be ${minutesWords(m.late)} late for its guest` : ""}.`)
                      .join(" ")}
              </p>
            </div>
          )}
          <Said said={said} />
        </ModalBody>
        <ModalFooter>
          {sooner && (
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => give(true)}>
              Put it first
            </button>
          )}
          <button type="button" className="btn btn-primary" disabled={pending || !pick} onClick={() => give(false)}>
            {pending ? "Saving…" : pick ? `${pick.verdict === "free" ? "Give" : "Give anyway"}, ${hhmm(pick.start)} to ${hhmm(pick.end)}` : "Give"}
          </button>
        </ModalFooter>
      </Modal>
    </>
  );
}

function verdict(c: FitChoice): string {
  if (c.verdict === "free") return `Free, ${hhmm(c.start)} to ${hhmm(c.end)}`;
  if (c.verdict === "off") return "Has a day off";
  if (c.verdict === "overtime") return `Would work until ${hhmm(c.end)}`;
  if (c.verdict === "full") return "Too much for one day";
  return c.late > 0 ? `Busy, ready ${minutesWords(c.late)} after the guest` : "Another guest would wait";
}

/** The front desk or a manager asks for a cleaning; the plan finds the person. */
export function OrderCleaningButton({ villas, day, today, className = "btn btn-secondary" }: { villas: { id: string; code: string }[]; day: string; today: string; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const { pending, said, run } = useAction();
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-haspopup="dialog">
        Order a cleaning
      </button>
      <Modal open={open} onOpenChange={setOpen} size="sm" ariaLabel="Order a cleaning" className="cl-modal">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run(() => orderCleaningAction({ villaId: String(f.get("villa")), day: String(f.get("day")), note: String(f.get("note") ?? ""), urgent: f.get("urgent") === "on" }));
          }}
        >
          <ModalHeader title="Order a cleaning" description="A free cleaner gets it on their phone right away, with the checklist." onClose={() => setOpen(false)} />
          <ModalBody>
            <div className="cl-form">
              <label>
                Villa
                <select name="villa" required defaultValue="">
                  <option value="" disabled>
                    Choose a villa
                  </option>
                  {villas.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.code}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Day
                <input type="date" name="day" required min={today} defaultValue={day} />
              </label>
              <label className="wide">
                What to do
                <textarea name="note" rows={3} maxLength={500} placeholder="For example: wash the terrace after the rain" />
              </label>
              <label className="wide tick">
                <input type="checkbox" name="urgent" />
                It cannot wait, put it first
              </label>
            </div>
            <Said said={said} />
          </ModalBody>
          <ModalFooter>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Finding a cleaner…" : "Order the cleaning"}
            </button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}
