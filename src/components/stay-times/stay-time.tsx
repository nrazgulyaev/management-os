"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { askStayTimeAction } from "@/features/stay-times/actions";
import type { Side } from "@/features/stay-times/stay-times-pure";

export interface StayTimeVM {
  side: Side;
  /** What is known or asked; null = nothing yet. */
  text: string | null;
  /** The guest's own words the time was read from. */
  words: string | null;
  /** The villa's hours do not allow this time. */
  outside: boolean;
  known: boolean;
  /** This person may ask, there is somewhere to ask, and the guest was not asked today. */
  canAsk: boolean;
}

/** The hour next to a stay, or a button that asks the guest for it. */
export function StayTime({ bookingId, guest, time }: { bookingId: string; guest: string; time: StayTimeVM }) {
  const [step, setStep] = useState<"idle" | "sure" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  function send() {
    setError(null);
    start(async () => {
      const r = await askStayTimeAction({ bookingId, side: time.side }).catch(() => ({ ok: false as const, error: "Not sent. Try again." }));
      if (!r.ok) {
        setStep("idle");
        setError(r.error);
        return;
      }
      setStep("sent");
      router.refresh();
    });
  }

  const text = step === "sent" && !time.known ? "asked just now" : time.text;
  return (
    <div className="stay-time" data-known={time.known ? "" : undefined} data-outside={time.outside ? "" : undefined}>
      {text && <span title={time.words ? `The guest wrote: “${time.words}”` : undefined}>{text}</span>}
      {time.canAsk && step === "idle" && (
        <button type="button" onClick={() => setStep("sure")} aria-label={`Ask ${guest} for the ${time.side} time`}>
          {text ? "Ask again" : "Ask the time"}
        </button>
      )}
      {step === "sure" && (
        <span className="sure" role="group" aria-label={`Send the question to ${guest}?`}>
          <button type="button" onClick={send} disabled={pending} autoFocus>
            {pending ? "Sending…" : "Send the question"}
          </button>
          <button type="button" onClick={() => setStep("idle")} disabled={pending}>
            Cancel
          </button>
        </span>
      )}
      {error && <em role="alert">{error}</em>}
    </div>
  );
}
