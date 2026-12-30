"use client";

import * as React from "react";
import { CloudUpload, AlertTriangle, RefreshCw } from "lucide-react";
import {
  PHOTO_QUEUE_EVENT,
  drainPendingPhotos,
  getPhotoQueueSummary,
  getQueueViewer,
  isDrainingPhotos,
  refreshQueueViewer,
  retryFailedPhotos,
} from "@/lib/development/client/offline-queue";

import { SignInToSync } from "@/components/field/sign-in-to-sync";

/**
 * Offline photo queue: drives the background drain (mount, `online`,
 * tab visibility, service-worker sync message, 60s poll) and renders an
 * honest status: "N photos waiting", "uploading", or "N failed — retry".
 * Renders nothing when the queue is empty.
 */
export function usePhotoSync(drive: boolean) {
  const [summary, setSummary] = React.useState({ total: 0, waiting: 0, failed: 0 });
  const [uploading, setUploading] = React.useState(false);
  const [signedOut, setSignedOut] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setSummary(await getPhotoQueueSummary());
    setUploading(isDrainingPhotos());
    setSignedOut(getQueueViewer() === null);
  }, []);

  const drain = React.useCallback(async (ignoreBackoff = false) => {
    setUploading(true);
    await drainPendingPhotos({ ignoreBackoff });
    await refresh();
  }, [refresh]);

  const retry = React.useCallback(async () => {
    setUploading(true);
    await retryFailedPhotos();
    await refresh();
  }, [refresh]);

  React.useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener(PHOTO_QUEUE_EVENT, onChange);
    if (!drive) {
      return () => window.removeEventListener(PHOTO_QUEUE_EVENT, onChange);
    }
    const tryDrain = (ignoreBackoff = false) => {
      if (navigator.onLine) void drain(ignoreBackoff);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") tryDrain(true);
    };
    const onSwMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === "drain-photos") tryDrain();
    };
    void refreshQueueViewer();
    tryDrain(true);
    // Signal is back: send now instead of waiting out the retry timer.
    const onOnline = () => void drain(true);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    const t = setInterval(() => tryDrain(), 60_000);
    return () => {
      window.removeEventListener(PHOTO_QUEUE_EVENT, onChange);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
      clearInterval(t);
    };
  }, [drive, drain, refresh]);

  return { summary, uploading, signedOut, retry };
}

export function PhotoSyncStatus({ drive = false, lang = "en" }: { drive?: boolean; lang?: "id" | "en" }) {
  const { summary, uploading, signedOut, retry } = usePhotoSync(drive);
  if (summary.total === 0) return null;
  const id = lang === "id";
  const plural = (n: number) => (id ? `${n} foto` : `${n} photo${n === 1 ? "" : "s"}`);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-soft bg-surface px-3 py-2 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 text-ink-2">
        {summary.failed > 0 ? (
          <AlertTriangle className="w-3.5 h-3.5 text-danger" strokeWidth={1.75} />
        ) : (
          <CloudUpload className="w-3.5 h-3.5" strokeWidth={1.75} />
        )}
        {uploading
          ? id
            ? `Mengirim ${plural(summary.waiting)}…`
            : `Uploading ${plural(summary.waiting)}…`
          : summary.failed > 0
            ? id
              ? `${plural(summary.failed)} gagal terkirim` + (summary.waiting > 0 ? `, ${summary.waiting} menunggu` : "")
              : `${plural(summary.failed)} failed to upload` + (summary.waiting > 0 ? `, ${summary.waiting} waiting` : "")
            : id
              ? `${plural(summary.waiting)} menunggu sinyal`
              : `${plural(summary.waiting)} waiting to upload`}
      </span>
      {summary.failed > 0 && !uploading && (
        <button
          type="button"
          onClick={() => void retry()}
          className="inline-flex items-center gap-1 min-h-[32px] px-2 rounded border border-line-soft text-ink hover:bg-muted/30"
        >
          <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
          {id ? "Coba lagi" : "Retry"}
        </button>
      )}
      {signedOut && !uploading && summary.waiting > 0 && <SignInToSync />}
    </div>
  );
}
