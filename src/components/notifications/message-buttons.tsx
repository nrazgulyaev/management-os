"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ActButton, Problem } from "@/components/finance/finance-form";
import {
  archiveInAppNotificationAction,
  cancelNotificationAction,
  deliverPendingNotificationsAction,
  markInAppNotificationReadAction,
  markNotificationSentAction,
  queueDigestNowAction,
  retryNotificationAction,
} from "@/features/notifications/actions";

type Act = (prev: null, fd: FormData) => Promise<{ ok: true } | { ok: false; error: string }>;

const withId = (action: Act, id: string) => async () => {
  const fd = new FormData();
  fd.set("id", id);
  const res = await action(null, fd);
  return res.ok ? { ok: true as const } : { ok: false as const, error: res.error };
};

export function MessageButtons({ id, status, canManage, canWrite }: { id: string; status: string; canManage: boolean; canWrite: boolean }) {
  if (status !== "queued" && status !== "failed") return null;
  return (
    <>
      {canManage && <ActButton label={status === "failed" ? "Try again" : "Send now"} busyLabel="Sending…" act={withId(retryNotificationAction as Act, id)} />}
      {canManage && status === "queued" && <ActButton label="I sent it myself" act={withId(markNotificationSentAction as Act, id)} />}
      {canWrite && <ActButton label="Do not send" sure="Take this message back? Nobody will get it." act={withId(cancelNotificationAction as Act, id)} />}
    </>
  );
}

export function InboxButtons({ id, status }: { id: string; status: string }) {
  return (
    <>
      {status === "unread" && <ActButton label="I have read it" act={withId(markInAppNotificationReadAction as Act, id)} />}
      {status !== "archived" && <ActButton label="Put away" act={withId(archiveInAppNotificationAction as Act, id)} />}
    </>
  );
}

export function QueueButtons({ waiting }: { waiting: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (call: () => Promise<string>) =>
    start(async () => {
      setSaid(null);
      setError(null);
      await call().then(setSaid, (e: Error) => setError(e.message || "That did not work. Try again."));
      router.refresh();
    });
  return (
    <span className="fin-act">
      <span className="chat-press">
        {said && <span role="status">{said}</span>}
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const res = await queueDigestNowAction(null, new FormData());
              if (!res.ok) throw new Error(res.error);
              return "The letter about the day is written.";
            })
          }
        >
          Write the letter about the day
        </button>
        {waiting && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const res = await deliverPendingNotificationsAction(null, new FormData());
                if (!res.ok) throw new Error(res.error);
                return `${res.sent ?? 0} sent${res.failed ? `, ${res.failed} not sent` : ""}.`;
              })
            }
          >
            {busy ? "Sending…" : "Send all that wait"}
          </button>
        )}
      </span>
      <Problem>{error}</Problem>
    </span>
  );
}
