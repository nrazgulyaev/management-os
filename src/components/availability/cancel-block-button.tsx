"use client";

import { ActButton } from "@/components/finance/finance-form";
import { cancelVillaCalendarBlockAction } from "@/features/availability/actions";

export function CancelBlockButton({ id }: { id: string }) {
  return (
    <ActButton
      label="Open the days"
      busyLabel="Opening…"
      sure="Open these days? Guests can book them again at once."
      act={async () => {
        const fd = new FormData();
        fd.set("id", id);
        const res = await cancelVillaCalendarBlockAction(null, fd);
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}
