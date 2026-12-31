"use client";

import { arrangeCareVisitsAction } from "@/features/villa-care/actions";
import { useCareAction } from "./care-popover";

/** Spreads the visits that do not fit over the days with room. */
export function ArrangeButton({ visits }: { visits: number }) {
  const { act, busy, error } = useCareAction();
  return (
    <div className="acts">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => arrangeCareVisitsAction())}>
        {busy ? "Moving" : `Move ${visits} to days with room`}
      </button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
