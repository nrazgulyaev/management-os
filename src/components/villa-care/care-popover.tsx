"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import type { CareVisit } from "@/features/villa-care/board";
import { CARE } from "@/features/villa-care/care-plan";
import { cancelCareVisitAction, moveCareVisitAction, planCareVisitsAction } from "@/features/villa-care/actions";
import { stayDay } from "@/lib/stay-dates";
import { CareIcon } from "./care-kind";

const WIDTH = 340;
const WHY = { guests: "It cannot be done on this day.", full: "It does not fit in the working day.", off: "The person has a day off." };
const FAILED = "That did not work. Try again.";

/** Runs a care action, then shows the calendar as it now is. */
export function useCareAction(onDone?: () => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const act = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>) =>
    start(async () => {
      setError(null);
      const res = await fn().catch(() => ({ ok: false as const, error: FAILED }));
      if (!res.ok) setError(res.error);
      else onDone?.();
      // After a refusal the page is out of date too.
      router.refresh();
    });
  return { act, busy, error };
}

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

/** The care visits of one villa on one day, with what can be done about them. */
export function CarePopover({
  visits,
  villa,
  date,
  anchor,
  canPlan,
  onClose,
}: {
  visits: CareVisit[];
  villa: string;
  date: string;
  anchor: DOMRect;
  canPlan: boolean;
  onClose: () => void;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<{ left: number; top: number }>({ left: -9999, top: 0 });
  const { act, busy, error } = useCareAction(onClose);
  const suggested = visits.filter((v) => v.state === "suggested");
  const plan = (list: CareVisit[]) => act(() => planCareVisitsAction({ visits: list.map((v) => ({ planId: v.planId!, date: v.date })) }));

  React.useLayoutEffect(() => {
    const height = box.current?.offsetHeight ?? 0;
    const below = anchor.bottom + 8;
    setPlace({
      left: Math.max(12, Math.min(anchor.left + anchor.width / 2 - WIDTH / 2, window.innerWidth - WIDTH - 12)),
      top: below + height > window.innerHeight - 12 ? Math.max(12, anchor.top - height - 8) : below,
    });
    box.current?.focus({ preventScroll: true });
  }, [anchor]);

  React.useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return (
    <div ref={box} className="care-pop" role="dialog" aria-label={`Care of ${villa}, ${stayDay(date)}`} tabIndex={-1} style={{ ...place, width: WIDTH }}>
      <header>
        <div>
          <b>{villa}</b>
          <span>
            {weekday(date)}, {stayDay(date)}
          </span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close">
          <X width={18} height={18} aria-hidden />
        </button>
      </header>
      {visits.some((v) => v.reason) && <p className="why">{visits.find((v) => v.reason)!.reason}</p>}
      <ul>
        {visits.map((v) => (
          <li key={v.key} data-state={v.clash ? "clash" : v.state}>
            <span className="ico">
              <CareIcon kind={v.kind} size={18} />
            </span>
            <div className="what">
              <b>{CARE[v.kind].label}</b>
              <small>
                {[
                  v.time,
                  v.state === "suggested" ? (v.late === "full" ? "later than usual, no room sooner" : v.late ? "later than usual, guests are in the way" : "suggested") : v.state === "done" ? "done" : (v.assignee ?? "nobody assigned yet"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              {v.clash && (
                <small className="warn">
                  {`${WHY[v.clash.why]} ${v.clash.to === null ? "There is no other day soon." : v.clash.to === date ? "Somebody else has room." : `${stayDay(v.clash.to)} suits.`}`}
                </small>
              )}
              {v.taskId && (
                <div className="acts">
                  <Link href={`/dashboard/operations/tasks/${v.taskId}`}>Open task</Link>
                  {canPlan && v.clash?.to && (
                    <button type="button" disabled={busy} onClick={() => act(() => moveCareVisitAction({ taskId: v.taskId! }))}>
                      {v.clash.to === date ? "Give to them" : `Move to ${stayDay(v.clash.to)}`}
                    </button>
                  )}
                  {canPlan && v.state === "planned" && (
                    <button type="button" disabled={busy} onClick={() => act(() => cancelCareVisitAction({ taskId: v.taskId! }))}>
                      Cancel visit
                    </button>
                  )}
                </div>
              )}
            </div>
            {canPlan && v.state === "suggested" && suggested.length > 1 && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => plan([v])} aria-label={`Plan ${CARE[v.kind].label}`}>
                Plan
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="err">
          {error}
        </p>
      )}
      {canPlan && suggested.length > 0 && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => plan(suggested)}>
          {busy ? "Planning" : suggested.length > 1 ? `Plan all ${suggested.length}` : `Plan ${CARE[suggested[0]!.kind].label}`}
        </button>
      )}
    </div>
  );
}
