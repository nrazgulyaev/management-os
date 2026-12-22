"use client";

import * as React from "react";
import { CloudUpload, AlertTriangle, RefreshCw, WifiOff } from "lucide-react";
import {
  PHOTO_QUEUE_EVENT,
  discardFieldOp,
  discardOfflinePhoto,
  drainPendingPhotos,
  getFieldQueueSnapshot,
  getQueueViewer,
  requestBackgroundSync,
  retryFailedPhotos,
} from "@/lib/development/client/offline-queue";
import { summarizeGroup, type FieldOp, type GroupSummary } from "@/lib/development/client/field-op-pure";
import { SignInToSync } from "@/components/field/sign-in-to-sync";
import type { OfflinePhoto } from "@/lib/development/client/offline-queue";

/**
 * Offline field sync state for ONE dependency group (an inspection, or a snag
 * created offline). Drives the drain (mount, `online`, tab visible, SW message,
 * 30s poll) and reports honestly what is still only on this device.
 */
export interface FieldGroupState {
  summary: GroupSummary;
  ops: FieldOp[];
  photos: OfflinePhoto[];
  online: boolean;
  syncing: boolean;
  /** The server says the session has ended: nothing can be sent until sign-in. */
  signedOut: boolean;
  retry: () => Promise<void>;
  discardFailed: () => Promise<void>;
  kick: () => Promise<void>;
}

const EMPTY: GroupSummary = { waiting: 0, failed: 0, conflicts: [], errors: [], pendingItemIds: new Set(), completionQueued: false };

export function useFieldGroup(
  group: string,
  owner: string,
  drive = true,
  scope?: { kindPrefix: string; photoTarget: string },
): FieldGroupState {
  const [snap, setSnap] = React.useState<{ ops: FieldOp[]; photos: OfflinePhoto[] }>({ ops: [], photos: [] });
  const [online, setOnline] = React.useState(true);
  const [syncing, setSyncing] = React.useState(false);
  const [signedOut, setSignedOut] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setSnap(await getFieldQueueSnapshot());
    setSignedOut(getQueueViewer() === null);
  }, []);
  const kick = React.useCallback(async (ignoreBackoff?: boolean) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    setSyncing(true);
    try {
      await drainPendingPhotos({ ignoreBackoff: ignoreBackoff === true });
    } finally {
      setSyncing(false);
      await refresh();
    }
  }, [refresh]);

  React.useEffect(() => {
    setOnline(navigator.onLine);
    void refresh();
    const onChange = () => void refresh();
    const onOnline = () => { setOnline(true); void kick(true); };
    const onOffline = () => setOnline(false);
    window.addEventListener(PHOTO_QUEUE_EVENT, onChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    if (!drive) {
      return () => {
        window.removeEventListener(PHOTO_QUEUE_EVENT, onChange);
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      };
    }
    // Opening or returning to the page retries at once; only the poll honours the backoff.
    const onVisible = () => { if (document.visibilityState === "visible") void kick(true); };
    const onSw = (e: MessageEvent) => { if (e.data && e.data.type === "drain-photos") void kick(); };
    void kick(true);
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener("message", onSw);
    const t = setInterval(() => void kick(), 30_000);
    return () => {
      window.removeEventListener(PHOTO_QUEUE_EVENT, onChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onSw);
      clearInterval(t);
    };
  }, [drive, kick, refresh]);

  const summary = React.useMemo(() => (group ? summarizeGroup(group, snap.ops, snap.photos, owner, scope) : EMPTY), [group, owner, snap, scope]);

  const retry = React.useCallback(async () => {
    setSyncing(true);
    try { await retryFailedPhotos(); } finally { setSyncing(false); await refresh(); }
  }, [refresh]);

  const discardFailed = React.useCallback(async () => {
    const all = group === "*";
    for (const o of snap.ops) if ((all ? !!scope && o.kind.startsWith(scope.kindPrefix) : o.group === group) && o.owner === owner && o.failed) await discardFieldOp(o.id);
    for (const p of snap.photos) if ((all ? !!scope && p.metadata.target === scope.photoTarget : p.metadata.group === group) && p.failed && (!p.metadata.owner || p.metadata.owner === owner)) await discardOfflinePhoto(p.id);
    await refresh();
  }, [group, owner, snap, scope, refresh]);

  return { summary, ops: snap.ops, photos: snap.photos, online, syncing, signedOut, retry, discardFailed, kick };
}

/** Queue a one-shot SW background sync (wakes the page to drain when connectivity returns). */
export function wakeSync() {
  void requestBackgroundSync();
}

export function FieldQueueBanner({ q, noun }: { q: FieldGroupState; noun: string }) {
  const { summary: s, online, syncing, signedOut } = q;
  if (s.waiting === 0 && s.failed === 0 && online) return null;
  if (s.waiting === 0 && s.failed === 0) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-md border border-line-soft bg-surface px-3 py-2 text-[13px] text-ink-2">
        <WifiOff className="w-4 h-4" strokeWidth={1.75} /> You are offline. Changes to this {noun} are saved on this device and sent when you reconnect.
      </div>
    );
  }
  return (
    <div role="status" className="flex flex-col gap-2 rounded-md border border-line-soft bg-surface px-3 py-2 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-ink-2">
          {s.failed > 0 ? <AlertTriangle className="w-4 h-4 text-danger" strokeWidth={1.75} /> : online ? <CloudUpload className="w-4 h-4" strokeWidth={1.75} /> : <WifiOff className="w-4 h-4" strokeWidth={1.75} />}
          {s.waiting > 0 && <>Saved on this device · {s.waiting} waiting to sync{syncing ? " (syncing…)" : !online ? " (offline)" : ""}</>}
          {s.waiting > 0 && s.failed > 0 && " · "}
          {s.failed > 0 && <span className="text-danger">{s.failed} could not sync</span>}
        </span>
        {s.failed > 0 && !syncing && (
          <span className="inline-flex gap-2">
            <button type="button" onClick={() => void q.retry()} className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded border border-line-soft text-ink">
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} /> Retry
            </button>
            <button type="button" onClick={() => void q.discardFailed()} className="min-h-[36px] px-3 rounded border border-line-soft text-ink-2">Discard failed</button>
          </span>
        )}
      </div>
      {signedOut && online && s.waiting > 0 && <SignInToSync />}
      {s.conflicts.map((c, i) => <p key={`c${i}`} className="text-danger">{c}</p>)}
      {s.errors.filter((e) => !s.conflicts.includes(e)).slice(0, 3).map((e, i) => <p key={`e${i}`} className="text-ink-3">{e}</p>)}
    </div>
  );
}
