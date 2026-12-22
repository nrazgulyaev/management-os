/**
 * Offline photo queue — pure drain logic (no IndexedDB, no fetch, no DOM).
 *
 * The browser wiring lives in offline-queue.ts; this module takes a store
 * and an uploader as arguments so the retry / backoff / failure rules can be
 * unit-tested in node. Invariants:
 *  - a photo is removed from the store ONLY after the uploader reports "ok"
 *  - transient failures back off exponentially and retry
 *  - permanent failures (or too many attempts) mark the photo `failed`; it is
 *    kept (never silently dropped) until the user retries or discards it
 */

export interface QueuedPhotoState {
  id: string;
  attempts?: number;
  /** ISO time before which the photo must not be retried (backoff). */
  nextAttemptAt?: string;
  failed?: boolean;
  lastError?: string;
}
import { errorText } from "@/lib/errors/user-error-pure";


export interface PhotoStore<P extends QueuedPhotoState> {
  list(): Promise<P[]>;
  remove(id: string): Promise<void>;
  update(id: string, patch: Partial<QueuedPhotoState>): Promise<void>;
}

export type UploadOutcome =
  | { kind: "ok" }
  /** `network`: the server was not reached (or the session ended); retried indefinitely. */
  | { kind: "retry"; reason: string; network?: boolean }
  | { kind: "permanent"; reason: string }
  /** Not this user's photo / not ready yet: leave untouched, no attempt counted. */
  | { kind: "skip" };

export const MAX_PHOTO_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 15 * 60_000;

export function backoffMs(attempts: number): number {
  const n = Math.max(1, attempts);
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (n - 1));
}

export interface DrainResult {
  uploaded: number;
  /** Failed this pass (retry scheduled or marked failed). */
  failed: number;
  /** Skipped because backoff has not elapsed or already marked failed. */
  skipped: number;
}

export async function drainPhotoQueue<P extends QueuedPhotoState>(opts: {
  store: PhotoStore<P>;
  upload: (photo: P) => Promise<UploadOutcome>;
  now?: () => number;
  /** Ignore backoff timers (manual retry / reconnect). */
  ignoreBackoff?: boolean;
  maxAttempts?: number;
}): Promise<DrainResult> {
  const now = opts.now ?? Date.now;
  const maxAttempts = opts.maxAttempts ?? MAX_PHOTO_ATTEMPTS;
  const result: DrainResult = { uploaded: 0, failed: 0, skipped: 0 };
  const photos = await opts.store.list();
  for (const photo of photos) {
    if (photo.failed) {
      result.skipped++;
      continue;
    }
    if (
      !opts.ignoreBackoff &&
      photo.nextAttemptAt &&
      Date.parse(photo.nextAttemptAt) > now()
    ) {
      result.skipped++;
      continue;
    }
    let outcome: UploadOutcome;
    try {
      outcome = await opts.upload(photo);
    } catch (e) {
      outcome = {
        kind: "retry",
        reason: errorText(e, "Upload failed"),
        network: true,
      };
    }
    if (outcome.kind === "skip") {
      result.skipped++;
      continue;
    }
    if (outcome.kind === "ok") {
      // Confirmed server success — only now is it safe to delete.
      await opts.store.remove(photo.id);
      result.uploaded++;
      continue;
    }
    const attempts = (photo.attempts ?? 0) + 1;
    result.failed++;
    const network = outcome.kind === "retry" && outcome.network === true;
    if (outcome.kind === "permanent" || (!network && attempts >= maxAttempts)) {
      await opts.store.update(photo.id, {
        attempts,
        failed: true,
        lastError: outcome.reason,
        nextAttemptAt: undefined,
      });
    } else {
      await opts.store.update(photo.id, {
        attempts,
        lastError: outcome.reason,
        nextAttemptAt: new Date(now() + backoffMs(attempts)).toISOString(),
      });
    }
  }
  return result;
}

/** Clear failed/backoff state so the next drain tries every photo again. */
export async function resetFailedPhotos<P extends QueuedPhotoState>(
  store: PhotoStore<P>,
): Promise<number> {
  const photos = await store.list();
  let n = 0;
  for (const p of photos) {
    if (p.failed || p.nextAttemptAt) {
      await store.update(p.id, {
        failed: false,
        attempts: 0,
        nextAttemptAt: undefined,
        lastError: undefined,
      });
      n++;
    }
  }
  return n;
}

export interface QueueSummary {
  total: number;
  waiting: number;
  failed: number;
}

export function summarizeQueue(photos: QueuedPhotoState[]): QueueSummary {
  const failed = photos.filter((p) => p.failed).length;
  return { total: photos.length, waiting: photos.length - failed, failed };
}

/** v4 UUID that also works in insecure contexts (no crypto.randomUUID). */
export function newClientId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0"));
  return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h.slice(6, 8).join("")}-${h.slice(8, 10).join("")}-${h.slice(10).join("")}`;
}
