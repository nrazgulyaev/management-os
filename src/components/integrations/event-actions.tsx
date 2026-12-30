"use client";

import { ActButton } from "@/components/finance/finance-form";
import { ignoreCalendarEventAction, materialiseCalendarEventAction } from "@/features/integrations/calendar-sync/actions";

const run = (action: typeof materialiseCalendarEventAction, id: string) => async () => {
  const fd = new FormData();
  fd.set("id", id);
  const res = await action(null, fd);
  return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
};

export function EventActions({ id }: { id: string }) {
  return (
    <>
      <ActButton label="Make a booking" busyLabel="Making…" className="btn btn-sm" act={run(materialiseCalendarEventAction, id)} />
      <ActButton label="Leave it out" sure="Leave this stay out? It will not become a booking." act={run(ignoreCalendarEventAction, id)} />
    </>
  );
}
