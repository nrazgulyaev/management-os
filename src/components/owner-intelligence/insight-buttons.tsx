"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  generateAllOwnerHealthSnapshotsAction,
  generateVillaHealthSnapshotAction,
  hideGuestReviewAction,
  markGuestReviewOwnerVisibleAction,
  refreshOwnerVisibleEventsAction,
} from "@/features/owner-intelligence/actions";
import {
  rebuildOwnerBookingSummariesAction,
  rebuildOwnerBookingSummaryForBookingAction,
  rebuildOwnerBookingSummaryForDirectRequestAction,
  rebuildOwnerRevenueSourceMonthlyAction,
} from "@/features/owner-bookings/actions";
import { scheduleFounderCallAction } from "@/features/owners/churn-actions";

type Said = { ok: boolean; error?: string };

const form = (values: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

/** One press; says what came of it. */
function Press({ label, busyLabel, done, className = "btn btn-secondary btn-sm", act }: { label: string; busyLabel: string; done: string; className?: string; act: () => Promise<Said> }) {
  const router = useRouter();
  const [said, setSaid] = React.useState<Said | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <span className="press">
      <button
        type="button"
        className={className}
        disabled={busy}
        onClick={() =>
          start(async () => {
            setSaid(null);
            const res = await act().catch(() => ({ ok: false, error: "That did not work. Try again." }));
            setSaid(res);
            if (res.ok) router.refresh();
          })
        }
      >
        {busy ? busyLabel : label}
      </button>
      {said && (
        <span role={said.ok ? "status" : "alert"} data-bad={!said.ok || undefined}>
          {said.ok ? done : (said.error ?? "That did not work. Try again.")}
        </span>
      )}
    </span>
  );
}

export function CheckVillasButton() {
  return <Press label="Check all villas now" busyLabel="Checking…" done="Checked" className="btn btn-primary" act={() => generateAllOwnerHealthSnapshotsAction(null, form())} />;
}

export function CheckVillaButton({ villaId, periodStart, periodEnd }: { villaId: string; periodStart: string; periodEnd: string }) {
  return (
    <Press label="Show this score to the owner" busyLabel="Saving…" done="Saved. The owner sees it now." className="btn btn-primary" act={() => generateVillaHealthSnapshotAction(null, form({ villaId, periodStart, periodEnd }))} />
  );
}

/** Everything an owner sees online: bookings first, then the income by source, then the calendar. */
export function UpdateCabinetsButton() {
  return (
    <Press
      label="Update what owners see"
      busyLabel="Updating…"
      done="Updated"
      className="btn btn-primary"
      act={async () => {
        for (const step of [rebuildOwnerBookingSummariesAction, rebuildOwnerRevenueSourceMonthlyAction, refreshOwnerVisibleEventsAction]) {
          const res = await step(null, form());
          if (!res.ok) return res;
        }
        return { ok: true };
      }}
    />
  );
}

export function UpdateBookingButton({ bookingId, requestId }: { bookingId: string | null; requestId: string | null }) {
  if (!bookingId && !requestId) return null;
  return (
    <Press
      label="Update what the owner sees"
      busyLabel="Updating…"
      done="Updated"
      className="btn btn-primary"
      act={() => (bookingId ? rebuildOwnerBookingSummaryForBookingAction(null, form({ bookingId })) : rebuildOwnerBookingSummaryForDirectRequestAction(null, form({ requestId: requestId! })))}
    />
  );
}

export function PlanCallButton({ ownerId }: { ownerId: string }) {
  return <Press label="Plan a call" busyLabel="Saving…" done="Written down in the owner's card" className="btn btn-primary" act={() => scheduleFounderCallAction(null, form({ ownerId }))} />;
}

export function OwnerSeesReview({ id, shown }: { id: string; shown: boolean }) {
  return shown ? (
    <Press key="hide" label="Hide from the owner" busyLabel="Hiding…" done="Hidden" className="btn btn-ghost btn-sm" act={() => hideGuestReviewAction(null, form({ id }))} />
  ) : (
    <Press key="show" label="Show to the owner" busyLabel="Saving…" done="The owner sees it" className="btn btn-ghost btn-sm" act={() => markGuestReviewOwnerVisibleAction(null, form({ id }))} />
  );
}
