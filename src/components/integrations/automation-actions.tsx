"use client";

import { ActButton } from "@/components/finance/finance-form";
import { runBookingAutomationForRecentBookingsAction, seedDefaultBookingAutomationRulesAction } from "@/features/booking-automation/actions";

export function RunAutomationForRecentButton() {
  return (
    <ActButton
      label="Make tasks for recent bookings"
      busyLabel="Making tasks…"
      done="Done. New tasks, if any, are in the list below."
      className="btn"
      act={async () => {
        const res = await runBookingAutomationForRecentBookingsAction(null, new FormData());
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

export function SeedDefaultRulesButton() {
  return (
    <ActButton
      label="Turn on the usual rules"
      busyLabel="Turning on…"
      className="btn btn-primary"
      act={async () => {
        const res = await seedDefaultBookingAutomationRulesAction(null, new FormData());
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}
