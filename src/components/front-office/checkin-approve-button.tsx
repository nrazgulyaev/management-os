"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { approveStayCheckinAction } from "@/features/checkins/mgmt-actions";

/**
 * Front office: approve a check-in the guest sent online, days ahead if you like.
 * The guest sees the door code on the arrival day, once the villa is ready.
 */
export function CheckinApproveButton({ bookingId }: { bookingId: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className="btn btn-primary"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const res = await approveStayCheckinAction(bookingId);
            if (!res.ok) {
              setError(res.error ?? "Could not approve.");
              return;
            }
            router.refresh();
          })
        }
      >
        {pending ? "Approving…" : "Approve check-in"}
      </button>
      {error && <span className="text-sm text-danger">{error}</span>}
    </div>
  );
}
