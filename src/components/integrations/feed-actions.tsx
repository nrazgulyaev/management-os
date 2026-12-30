"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";
import { ArchiveConfirmDialog } from "@/components/ui/primitives";
import {
  archiveCalendarFeedAction,
  pauseCalendarFeedAction,
  resumeCalendarFeedAction,
  syncCalendarFeedAction,
} from "@/features/integrations/calendar-sync/actions";

/**
 * Stage 10.E.7 — wrapped the destructive Archive in <ArchiveConfirmDialog>.
 * Pause / Resume / Sync are non-destructive (reversible state) so they
 * stay one-click.
 */
export function FeedActions({ id, status }: { id: string; status: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const run = (action: typeof syncCalendarFeedAction) => {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("id", id);
      const res = await action(null, fd);
      if (!res.ok) setError(res.error);
      else if ("result" in res && res.result) {
        const r = res.result;
        setInfo(
          `${r.fetched} ${r.fetched === 1 ? "stay" : "stays"} read, ${r.inserted} new, ${r.updated} changed, ${r.cancelled} cancelled.`,
        );
      }
    });
  };

  return (
    <div className="chat-press">
      {info && <span role="status">{info}</span>}
      {error && <span className="text-danger" role="alert">{error}</span>}
      <Button disabled={pending} onClick={() => run(syncCalendarFeedAction)}>
        <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
        Read it now
      </Button>
      {status === "active" ? (
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() => run(pauseCalendarFeedAction)}
        >
          Pause
        </Button>
      ) : status === "paused" || status === "error" ? (
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() => run(resumeCalendarFeedAction)}
        >
          Turn on
        </Button>
      ) : null}
      {status !== "archived" && (
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() => setConfirmOpen(true)}
        >
          Put away
        </Button>
      )}
      <ArchiveConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={async () => {
          await new Promise<void>((resolve, reject) => {
            startTransition(async () => {
              setError(null);
              const fd = new FormData();
              fd.set("id", id);
              const res = await archiveCalendarFeedAction(null, fd);
              if (!res.ok) {
                setError(res.error);
                reject(new Error(res.error));
                return;
              }
              resolve();
            });
          });
        }}
        entityName="this calendar link"
      />
    </div>
  );
}
