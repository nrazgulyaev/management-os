"use client";

import { showDate } from "@/lib/display";
import * as React from "react";
import { useRouter } from "next/navigation";
import { IdOcrPreview, type OcrPayload } from "@/components/front-office/id-ocr-preview";
import {
  type CheckinFlowState,
  type CheckinStep,
  canAdvance,
  completeStep,
} from "@/features/front-office/checkin-state";
import { completeCheckinAction } from "@/features/front-office/checkin-actions";

export interface CheckinBookingSummary {
  guestName: string;
  villaName: string;
  checkIn: string;
  checkOut: string;
  pax: string;
}

const STEP_ORDER: CheckinStep[] = ["identity", "stay", "sign", "handover"];

/** Mock's 4-step language (cabinets/mgmt-p2/front-office.html `STEPS` —
 *  verify / passport / registration / villa code), mapped onto the live
 *  FSM order (identity → stay → sign → handover). */
const STEP_TITLES: Record<CheckinStep, string> = {
  identity: "Verify passport / ID",
  stay: "Verify guest & stay",
  sign: "Registration",
  handover: "Villa code & welcome",
};

function genDoorCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function CheckinClient({
  bookingId,
  staffUserId,
  initialState,
  booking,
  issuedDoorCode,
}: {
  bookingId: string;
  staffUserId: string;
  initialState: CheckinFlowState;
  booking: CheckinBookingSummary;
  issuedDoorCode: string | null;
}) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  // One stable code for this check-in (reuse an already-issued one).
  const doorCode = React.useMemo(() => issuedDoorCode ?? genDoorCode(), [issuedDoorCode]);

  // --- step FSM (logic unchanged; chrome restyled to the mock stepper) ---
  const [state, setState] = React.useState<CheckinFlowState>(initialState);
  const [busy, setBusy] = React.useState(false);

  function patchStep(patch: Partial<CheckinFlowState["steps"][CheckinStep]>) {
    setState((s) => ({
      ...s,
      steps: { ...s.steps, [s.currentStep]: { ...s.steps[s.currentStep], ...patch, step: s.currentStep } },
    }));
  }

  async function onComplete(final: CheckinFlowState) {
    const res = await completeCheckinAction({
      bookingId,
      steps: final.steps as unknown as Record<string, unknown>,
      doorCode,
    });
    if (res.ok) router.push("/dashboard/front-office/arrivals");
    else setError(res.error ?? "Could not complete check-in.");
  }

  function onCancel() {
    router.push("/dashboard/front-office/arrivals");
  }

  async function advance() {
    if (!canAdvance(state)) return;
    if (state.currentStep === "handover") {
      const finished = completeStep(state, "handover", staffUserId);
      setState(finished);
      setBusy(true);
      try {
        await onComplete(finished);
      } finally {
        setBusy(false);
      }
      return;
    }
    setState((s) => completeStep(s, s.currentStep, staffUserId));
  }

  const idx = STEP_ORDER.indexOf(state.currentStep);
  const blocked = !canAdvance(state);

  function renderStepBody(step: CheckinStep) {
    if (step === "identity") {
      return (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-ink-3">
            Verify the guest&apos;s ID. Enter the details from the document
            (live OCR capture is a follow-up — manual entry is audit-logged).
          </p>
          <IdOcrPreview
            ocr={(state.steps.identity.payload ?? null) as OcrPayload | null}
            onChange={(next) =>
              patchStep({
                payload: { ...next, ocrSuccess: !!next.name },
                manualOverride: true,
              })
            }
          />
        </div>
      );
    }
    if (step === "stay") {
      return (
        <div className="flex flex-col gap-3">
          <div className="rounded-[var(--r-md)] border border-line-soft bg-cream-warm p-3 text-sm">
            <div className="font-medium text-ink">{booking.guestName}</div>
            <div className="text-ink-3">
              {booking.villaName} · {showDate(booking.checkIn)} → {showDate(booking.checkOut)} · {booking.pax}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!state.steps.stay.completedAt}
              onChange={(e) =>
                patchStep({
                  completedAt: e.target.checked ? new Date().toISOString() : undefined,
                })
              }
            />
            Stay details confirmed with the guest
          </label>
        </div>
      );
    }
    if (step === "sign") {
      return (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!state.steps.sign.completedAt}
            onChange={(e) =>
              patchStep({
                completedAt: e.target.checked ? new Date().toISOString() : undefined,
                payload: { signed: e.target.checked },
              })
            }
          />
          Guest signed the registration form (digital or paper)
        </label>
      );
    }
    // handover
    return (
      <div className="flex flex-col gap-3">
        <div className="rounded-[var(--r-md)] border border-line-soft bg-cream-warm p-4 text-center flex flex-col gap-2">
          <div className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-ink-4">
            Villa door code
          </div>
          <div className="fo-keycode">{doorCode}</div>
          <div className="text-xs text-ink-4">
            Share with the guest and confirm the key handover below.
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!state.steps.handover.completedAt}
            onChange={(e) =>
              patchStep({
                completedAt: e.target.checked ? new Date().toISOString() : undefined,
                payload: { doorCode },
              })
            }
          />
          Key &amp; door code handed to the guest
        </label>
      </div>
    );
  }

  return (
    <>
      {error && <p className="text-sm text-danger mb-2">{error}</p>}
      <div className="card px-5 py-[18px]">
        <div className="fo-checkin-steps">
          {STEP_ORDER.map((s, i) => {
            const done = i < idx || (s === "handover" && !!state.steps.handover.completedAt);
            const active = i === idx;
            return (
              <section
                key={s}
                className={`fo-checkin-step${done ? " is-done" : ""}${active ? " is-active" : ""}`}
              >
                <header className="fo-step-head">
                  <span className="fo-step-n" aria-hidden>
                    {done ? "✓" : i + 1}
                  </span>
                  <span className="fo-step-ttl">{STEP_TITLES[s]}</span>
                </header>
                {active && (
                  <div className="fo-step-body">
                    {renderStepBody(s)}
                    <footer className="flex items-center justify-end gap-2 mt-4 pt-3 border-t border-line-soft">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={onCancel}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-accent btn-sm"
                        disabled={blocked || busy}
                        onClick={advance}
                      >
                        {s === "handover"
                          ? busy
                            ? "Completing…"
                            : "Issue code & finish check-in"
                          : "Next"}
                      </button>
                    </footer>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
