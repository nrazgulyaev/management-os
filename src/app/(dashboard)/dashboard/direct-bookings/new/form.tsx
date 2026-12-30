"use client";

import { startTransition, useActionState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WorkCard } from "@/components/dashboard/work-page";
import { createDirectBookingOnBehalfAction } from "@/features/direct-booking/operator-create";
import type { ActionResult } from "@/features/projects/actions";

type State = (ActionResult & { holdId?: string }) | null;

function Line({ label, bad, children }: { label: string; bad?: string[]; children: React.ReactNode }) {
  return (
    <label>
      <span className="text-label">{label}</span>
      {children}
      {bad?.[0] && <small data-bad>{bad[0]}</small>}
    </label>
  );
}

export function CreateDirectBookingForm({ villas, today }: { villas: { id: string; label: string }[]; today: string }) {
  const router = useRouter();
  const [state, dispatch, busy] = useActionState<State, FormData>(createDirectBookingOnBehalfAction, null);
  const bad = state && !state.ok ? (state.fieldErrors ?? {}) : {};

  useEffect(() => {
    if (state?.ok && state.holdId) router.push(`/dashboard/direct-bookings/${state.holdId}`);
  }, [state, router]);

  return (
    <form
      className="sheet-form site-form"
      onSubmit={(e) => {
        // Sent by hand so that a refusal keeps what was typed.
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => dispatch(data));
      }}
    >
      <div className="new-stay">
        <WorkCard title="The stay">
          <Line label="Villa" bad={bad.villaId}>
            <select name="villaId" required defaultValue={villas.length === 1 ? villas[0]!.id : ""}>
              <option value="" disabled>
                Choose a villa
              </option>
              {villas.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Line>
          <div className="two">
            <Line label="Arrival" bad={bad.checkIn}>
              <input type="date" name="checkIn" min={today} required />
            </Line>
            <Line label="Departure" bad={bad.checkOut}>
              <input type="date" name="checkOut" min={today} required />
            </Line>
          </div>
          <Line label="Guests" bad={bad.guestCount}>
            <input type="number" name="guestCount" min={1} max={40} defaultValue={2} required />
          </Line>
          <p className="case-none">The price is counted from your price rules. No card is charged: the guest pays you directly or by a link you send later.</p>
        </WorkCard>
        <WorkCard title="The guest">
          <p className="case-none">With a name and an email a request opens at once. You can leave this empty and add it later.</p>
          <div className="two">
            <Line label="First name" bad={bad.guestFirstName}>
              <input name="guestFirstName" autoComplete="off" />
            </Line>
            <Line label="Last name" bad={bad.guestLastName}>
              <input name="guestLastName" autoComplete="off" />
            </Line>
            <Line label="Email" bad={bad.guestEmail}>
              <input type="email" name="guestEmail" autoComplete="off" />
            </Line>
            <Line label="Phone" bad={bad.guestPhone}>
              <input name="guestPhone" inputMode="tel" autoComplete="off" placeholder="+62" />
            </Line>
            <Line label="Country" bad={bad.guestCountry}>
              <input name="guestCountry" autoComplete="off" />
            </Line>
            <Line label="Arrival time" bad={bad.arrivalTime}>
              <input type="time" name="arrivalTime" />
            </Line>
          </div>
          <Line label="Why they come" bad={bad.purposeOfStay}>
            <select name="purposeOfStay" defaultValue="">
              <option value="">Not known</option>
              <option value="holiday">Holiday</option>
              <option value="family">Family</option>
              <option value="honeymoon">Honeymoon</option>
              <option value="business">Business</option>
              <option value="event">Event</option>
              <option value="other">Other</option>
            </select>
          </Line>
          <Line label="What they asked for" bad={bad.specialRequests}>
            <textarea name="specialRequests" rows={3} placeholder="Airport pickup, baby chair, late departure" />
          </Line>
        </WorkCard>
      </div>
      {state && !state.ok && (
        <p role="alert" className="said" data-bad>
          {state.error}
        </p>
      )}
      <div className="set-go">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Checking the dates…" : "Hold the dates"}
        </button>
        <Link href="/dashboard/direct-bookings/holds" className="btn btn-ghost">
          Cancel
        </Link>
      </div>
    </form>
  );
}
