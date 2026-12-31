"use client";

import * as React from "react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { moveBookingAction, planMoveAction } from "@/features/calendar/actions";
import type { BoardStay, MovePlan } from "@/features/calendar/board-types";
import { dayMonth, money, plural } from "./board-math";
import type { MoveTarget } from "./stay-panel";

const OFFLINE = "That did not work. Check your connection and try again.";

/** Checks the new place of a booking, shows the price difference and asks. */
export function MoveModal({
  stay,
  to,
  onClose,
  onMoved,
}: {
  stay: BoardStay;
  to: MoveTarget;
  onClose: () => void;
  onMoved: (text: string) => void;
}) {
  const [plan, setPlan] = React.useState<MovePlan | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [price, setPrice] = React.useState<"keep" | "suggested" | "own">("keep");
  const [own, setOwn] = React.useState("");
  const [saving, start] = React.useTransition();

  React.useEffect(() => {
    let gone = false;
    void planMoveAction({ bookingId: stay.id, to })
      .catch(() => ({ ok: false as const, error: OFFLINE }))
      .then((res) => {
        if (gone) return;
        if (!res.ok) return setError(res.error);
        setPlan(res.plan);
        setOwn(String((res.plan.suggestedTotalMinor ?? res.plan.totalMinor) / 100));
      });
    return () => {
      gone = true;
    };
  }, [stay.id, to]);

  const ownMinor = Math.round(Number(own.replace(/[\s,]/g, "")) * 100);
  const ownBad = price === "own" && !(own.trim() !== "" && Number.isFinite(ownMinor) && ownMinor >= 0);
  const difference = plan?.suggestedTotalMinor == null ? null : plan.suggestedTotalMinor - plan.totalMinor;

  const confirm = () =>
    start(async () => {
      if (!plan) return;
      const res = await moveBookingAction({
        bookingId: stay.id,
        to,
        expected: { villaId: plan.from.villaId, checkIn: plan.from.checkIn, checkOut: plan.from.checkOut },
        totalMinor: price === "keep" ? null : price === "suggested" ? plan.suggestedTotalMinor : ownMinor,
      }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (res.ok) onMoved(`${plan.label}: moved.${res.tasksMoved > 0 ? ` ${plural(res.tasksMoved, "task")} moved along.` : ""}`);
      else setError(res.error);
    });

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="md">
      <ModalHeader title={`Change the booking of ${stay.label}?`} onClose={onClose} />
      <ModalBody className="lc-move">
        {!plan && !error && <p role="status">Checking the dates and the price…</p>}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {plan && (
          <>
            <dl>
              <dt>Now</dt>
              <dd>
                {plan.from.villa}, {dayMonth(plan.from.checkIn)} to {dayMonth(plan.from.checkOut)}, {plural(plan.from.nights, "night")}
              </dd>
              <dt>After</dt>
              <dd>
                <strong>
                  {plan.to.villa}, {dayMonth(plan.to.checkIn)} to {dayMonth(plan.to.checkOut)}, {plural(plan.to.nights, "night")}
                </strong>
              </dd>
            </dl>
            {plan.priceFixed ? <p>The price agreed on the platform stays the same.</p> : <fieldset>
              <legend>Price of the stay</legend>
              <label>
                <input type="radio" name="price" checked={price === "keep"} onChange={() => setPrice("keep")} />
                <span>Keep {money(plan.totalMinor, plan.currency)}</span>
              </label>
              {difference !== null && difference !== 0 && (
                <label>
                  <input type="radio" name="price" checked={price === "suggested"} onChange={() => setPrice("suggested")} />
                  <span>
                    Change to {money(plan.suggestedTotalMinor!, plan.currency)}{" "}
                    <small>
                      ({difference > 0 ? "+" : "−"}
                      {money(Math.abs(difference), plan.currency)} by today&apos;s calendar prices)
                    </small>
                  </span>
                </label>
              )}
              {difference === 0 && <p>The calendar price of the new nights is the same.</p>}
              <label>
                <input type="radio" name="price" checked={price === "own"} onChange={() => setPrice("own")} />
                <span>Another total, {plan.currency}</span>
              </label>
              {price === "own" && <input className="input" inputMode="decimal" aria-label={`Total in ${plan.currency}`} aria-invalid={ownBad} value={own} onChange={(e) => setOwn(e.target.value)} />}
            </fieldset>}
            {plan.warnings.map((w) => (
              <p key={w} className="lc-warn">
                {w}
              </p>
            ))}
            <p>The guest is not told automatically.</p>
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {plan ? "Cancel" : "Close"}
        </button>
        {plan && (
          <button type="button" className="btn btn-primary" onClick={confirm} disabled={saving || ownBad || error !== null}>
            {saving ? "Saving…" : "Change booking"}
          </button>
        )}
      </ModalFooter>
    </Modal>
  );
}
