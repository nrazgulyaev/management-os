"use client";

import { useState, useTransition } from "react";
import { ActButton } from "@/components/finance/finance-form";
import { runJobManuallyAction, seedDefaultJobDefinitionsAction } from "@/features/jobs/actions";
import { expireStaleJobLocksAction, forceReleaseJobLockAction } from "@/features/jobs/lock-actions";
import { runState } from "./words";

const withKey = (jobKey: string) => {
  const fd = new FormData();
  fd.set("jobKey", jobKey);
  return fd;
};

/** Says how it went: a job that ran is not yet a job that worked. */
export function RunNowButton({ jobKey }: { jobKey: string }) {
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setSaid(null);
            const res = await runJobManuallyAction(null, withKey(jobKey));
            setSaid(res.ok ? { text: [runState(res.status ?? "success").label, res.summary].filter(Boolean).join(". "), bad: res.status === "failed" } : { text: res.error, bad: true });
          })
        }
      >
        {pending ? "Working…" : "Do it now"}
      </button>
      {said && (
        <small className={said.bad ? "text-danger" : undefined} role="status">
          {said.text}
        </small>
      )}
    </>
  );
}

export function AddUsualJobsButton({ className = "btn" }: { className?: string }) {
  return (
    <ActButton
      label="Add the usual work"
      busyLabel="Adding…"
      className={className}
      act={async () => {
        const res = await seedDefaultJobDefinitionsAction(null, new FormData());
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

export function FreeOldLocksButton() {
  return (
    <ActButton
      label="Free everything that is stuck"
      busyLabel="Freeing…"
      className="btn btn-primary"
      act={async () => {
        const res = await expireStaleJobLocksAction(null, new FormData());
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

export function FreeLockButton({ jobKey }: { jobKey: string }) {
  return (
    <ActButton
      label="Free it"
      busyLabel="Freeing…"
      sure="Free this work? If it is still going, it may run twice."
      act={async () => {
        const res = await forceReleaseJobLockAction(null, withKey(jobKey));
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}
