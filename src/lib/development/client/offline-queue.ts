/**
 * Stage 5.I — Client-side offline queue helpers (IndexedDB).
 *
 * Browser-only. Used by client components to queue POST/PUT/PATCH
 * actions when navigator.onLine === false; the service worker drains
 * the queue via background sync when connectivity returns.
 *
 * Pure logic delegates to IndexedDB through a small async API. Pure
 * helpers (deduplication, fingerprinting) are exported separately for
 * unit testing and reused server-side via the same code surface.
 */

import {
  drainPhotoQueue,
  resetFailedPhotos,
  summarizeQueue,
  newClientId,
  type PhotoStore,
  type QueueSummary,
  type QueuedPhotoState,
  type UploadOutcome,
} from "./photo-drain";
import {
  coalesceTargets,
  drainFieldOps,
  nextSeq,
  resetFailedOps,
  type FieldOp,
  type OpStore,
} from "./field-op-pure";

const DB_NAME = "arconique-offline";
const DB_VERSION = 1;
const QUEUE_STORE = "queue";
const PHOTO_STORE = "photos";

export interface OfflineAction {
  id: string;
  endpoint: string;
  method: "POST" | "PUT" | "PATCH";
  payload: unknown;
  createdAt: string;
  failures: number;
  lastAttempt?: string;
  lastFailureReason?: string;
}

export interface OfflinePhoto extends QueuedPhotoState {
  id: string;
  blob: Blob;
  metadata: {
    siteReportId?: string;
    /** Dev OS photo inbox: project the photo belongs to (when no siteReportId). */
    projectId?: string;
    /** Unit (villa) the photo is about. */
    villaId?: string;
    /** Free-text place on site (inbox photos). */
    location?: string;
    /** ISO capture time. */
    takenAt?: string;
    description?: string;
    /** Stage 11.B.2 — field-task photo context. Populated when the
     *  photo was captured against an operations task in the field PWA;
     *  the background-sync drain knows to attach via the existing
     *  /attachments registry instead of the site-report flow. */
    taskId?: string;
    /** Generic attachment parent (preferred over taskId when set). The
     *  server re-checks the parent belongs to the caller's org. */
    target?: "task" | "checklist_item" | "maintenance_ticket" | "inspection_item" | "punch_item";
    targetId?: string;
    /** Wave 11 B — offline field sync. `inspection_item` / `punch_item` photos are
     *  uploaded by their own request -> PUT -> register actions. */
    /** Dependency group (inspection id, or the punch snag's client op id). */
    group?: string;
    /** For a snag created offline: its client op id (resolved server-side). */
    targetClientId?: string;
    photoKind?: "before" | "after";
    /** App-user id that queued it; the server refuses a different login. */
    owner?: string;
    fileName?: string;
    /** Stage 11.B.2 — geo fix at capture time (from <GeoCheckIn>). */
    geo?: {
      lat: number;
      lng: number;
      accuracy_m: number;
    };
  };
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Pure helpers (testable without IndexedDB)
// ---------------------------------------------------------------------------

export function generateClientActionId(): string {
  return newClientId();
}

export function isDuplicateAction(
  candidate: OfflineAction,
  existing: OfflineAction[],
): boolean {
  return existing.some((e) => e.id === candidate.id);
}

export function shouldRetry(action: OfflineAction, maxFailures = 5): boolean {
  return action.failures < maxFailures;
}

// ---------------------------------------------------------------------------
// IndexedDB API (browser-only)
// ---------------------------------------------------------------------------

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  if (!isBrowser()) {
    return Promise.reject(new Error("IndexedDB not available"));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(PHOTO_STORE)) {
        db.createObjectStore(PHOTO_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function queueOfflineAction(
  action: Omit<OfflineAction, "id" | "createdAt" | "failures">,
): Promise<string> {
  const db = await openDb();
  const id = generateClientActionId();
  const record: OfflineAction = {
    ...action,
    id,
    createdAt: new Date().toISOString(),
    failures: 0,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    tx.objectStore(QUEUE_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return id;
}

export async function getPendingActions(): Promise<OfflineAction[]> {
  const db = await openDb();
  return new Promise<OfflineAction[]>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readonly");
    const req = tx.objectStore(QUEUE_STORE).getAll();
    // The shared `queue` store also holds field ops (no endpoint); those drain via drainFieldOps.
    req.onsuccess = () => resolve((req.result as OfflineAction[]).filter((a) => !!a.endpoint));
    req.onerror = () => reject(req.error);
  });
}

export async function clearAction(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    tx.objectStore(QUEUE_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getQueueSize(): Promise<number> {
  const items = await getPendingActions();
  return items.length;
}

export async function queueOfflinePhoto(input: {
  blob: Blob;
  metadata: OfflinePhoto["metadata"];
}): Promise<string> {
  const db = await openDb();
  const id = generateClientActionId();
  // The bytes, not the Blob: some WebKit sessions (e.g. private browsing)
  // cannot store a Blob, and a failed Blob put on a retake left the photo
  // store locked, so trying the Blob first is not safe.
  await putPhoto(db, {
    id,
    bytes: await input.blob.arrayBuffer(),
    mime: input.blob.type,
    metadata: input.metadata,
    createdAt: new Date().toISOString(),
  });
  notifyPhotoQueueChanged();
  return id;
}

/** As stored: bytes; photos queued by earlier releases hold a Blob. */
type StoredPhoto =
  | OfflinePhoto
  | (Omit<OfflinePhoto, "blob"> & { bytes: ArrayBuffer; mime: string });

function putPhoto(db: IDBDatabase, record: StoredPhoto): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, "readwrite");
    const store = tx.objectStore(PHOTO_STORE);
    const m = record.metadata;
    if (m.target === "inspection_item") {
      // An inspection item has one photo: a retake replaces the unsent one.
      const all = store.getAll();
      all.onsuccess = () => {
        for (const p of all.result as OfflinePhoto[]) {
          if (p.metadata.target === m.target && p.metadata.targetId === m.targetId && p.metadata.owner === m.owner) store.delete(p.id);
        }
        store.put(record);
      };
    } else {
      store.put(record);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Could not save on this device"));
  });
}

export async function getPendingPhotos(): Promise<OfflinePhoto[]> {
  const db = await openDb();
  return new Promise<OfflinePhoto[]>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, "readonly");
    const req = tx.objectStore(PHOTO_STORE).getAll();
    // Stored under random ids: upload in the order they were taken.
    req.onsuccess = () => resolve((req.result as StoredPhoto[])
      .map((p): OfflinePhoto => {
        if ("blob" in p) return p;
        const { bytes, mime, ...rest } = p;
        return { ...rest, blob: new Blob([bytes], { type: mime }) };
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    req.onerror = () => reject(req.error);
  });
}

export async function clearPhoto(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, "readwrite");
    tx.objectStore(PHOTO_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateOfflinePhoto(
  id: string,
  patch: Partial<QueuedPhotoState>,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, "readwrite");
    const store = tx.objectStore(PHOTO_STORE);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const cur = getReq.result as OfflinePhoto | undefined;
      if (cur) store.put({ ...cur, ...patch });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------------------------------------------------------------------------
// Field ops (wave 11 B): inspection answers / completion, punch create / status.
// Same IndexedDB `queue` store as legacy actions (told apart by `kind`, no
// `endpoint`); ordering + dependency rules live in field-op-pure.ts.
// ---------------------------------------------------------------------------

export async function listFieldOps(): Promise<FieldOp[]> {
  const db = await openDb();
  return new Promise<FieldOp[]>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readonly");
    const req = tx.objectStore(QUEUE_STORE).getAll();
    req.onsuccess = () =>
      resolve((req.result as Array<FieldOp & { endpoint?: string }>).filter((o) => !o.endpoint && typeof o.kind === "string"));
    req.onerror = () => reject(req.error);
  });
}

/**
 * Queue one op. Stable client id (also the server's idempotency key). A newer op
 * with the same coalesceKey (e.g. the same inspection item) replaces an older
 * unsent one in the same transaction.
 */
export async function enqueueFieldOp(
  input: Omit<FieldOp, "id" | "seq" | "createdAt"> & { id?: string },
): Promise<FieldOp> {
  const db = await openDb();
  const id = input.id ?? newClientId();
  const op = await new Promise<FieldOp>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    const store = tx.objectStore(QUEUE_STORE);
    const all = store.getAll();
    let created: FieldOp | null = null;
    all.onsuccess = () => {
      const existing = (all.result as Array<FieldOp & { endpoint?: string }>).filter((o) => !o.endpoint && typeof o.kind === "string");
      const last = existing.reduce((m, o) => Math.max(m, o.seq), 0);
      created = { ...input, id, seq: nextSeq(last), createdAt: new Date().toISOString() };
      for (const dup of coalesceTargets(existing, created)) store.delete(dup);
      store.put(created);
    };
    tx.oncomplete = () => (created ? resolve(created) : reject(new Error("enqueue failed")));
    tx.onerror = () => reject(tx.error);
  });
  notifyPhotoQueueChanged();
  return op;
}

async function patchFieldOp(id: string, patch: Partial<FieldOp>): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, "readwrite");
    const store = tx.objectStore(QUEUE_STORE);
    const g = store.get(id);
    g.onsuccess = () => {
      if (g.result) store.put({ ...g.result, ...patch });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function discardFieldOp(id: string): Promise<void> {
  await clearAction(id);
  notifyPhotoQueueChanged();
}

const idbOpStore: OpStore = {
  list: listFieldOps,
  remove: clearAction,
  update: patchFieldOp,
};

/** Photos whose dependency group still has an unsent barrier op (e.g. the snag create) wait. */
async function photosReady(photos: OfflinePhoto[]): Promise<OfflinePhoto[]> {
  const withGroup = photos.filter((p) => p.metadata.group);
  if (withGroup.length === 0) return photos;
  let blocked = new Set<string>();
  try {
    blocked = new Set((await listFieldOps()).filter((o) => o.barrier).map((o) => o.group));
  } catch {
    /* no IndexedDB */
  }
  return photos.filter((p) => !p.metadata.group || !blocked.has(p.metadata.group));
}

const idbPhotoStore: PhotoStore<OfflinePhoto> = {
  list: async () => photosReady(await getPendingPhotos()),
  remove: clearPhoto,
  update: updateOfflinePhoto,
};

export interface PhotoDrainResult {
  uploaded: number;
  failed: number;
  remaining: number;
}

export const PHOTO_QUEUE_EVENT = "arconique:photo-queue-changed";

// Other tabs share the same IndexedDB queue: tell them too, so their counts stay right.
const otherTabs =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("arconique-field-queue") : null;
if (otherTabs) otherTabs.onmessage = () => window.dispatchEvent(new Event(PHOTO_QUEUE_EVENT));

function notifyPhotoQueueChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PHOTO_QUEUE_EVENT));
    otherTabs?.postMessage("changed");
  }
}

/** All queued field work on this device (ops + photos) for one dependency group. */
export async function getFieldQueueSnapshot(): Promise<{ ops: FieldOp[]; photos: OfflinePhoto[] }> {
  try {
    return { ops: await listFieldOps(), photos: await getPendingPhotos() };
  } catch {
    return { ops: [], photos: [] };
  }
}

export async function getPhotoQueueSummary(): Promise<QueueSummary> {
  try {
    const photos = await getPendingPhotos();
    // On a shared device, another user's photos are not this user's to send.
    return summarizeQueue(photos.filter((p) => !queueViewer || !p.metadata.owner || p.metadata.owner === queueViewer));
  } catch {
    return { total: 0, waiting: 0, failed: 0 };
  }
}

/**
 * Who the queue would send as: an app-user id, null when signed out, undefined
 * while unknown (offline, or the server has not answered yet).
 */
let queueViewer: string | null | undefined;

export function getQueueViewer(): string | null | undefined {
  return queueViewer;
}

/** Ask the server who is signed in. Keeps the last answer when it cannot be reached. */
export async function refreshQueueViewer(): Promise<void> {
  if (!isBrowser() || navigator.onLine === false) return;
  try {
    const res = await fetch("/api/offline-sync/viewer", { cache: "no-store" });
    if (!res.ok) return;
    const { viewerId } = (await res.json()) as { viewerId: string | null };
    if (viewerId === queueViewer) return;
    queueViewer = viewerId;
    notifyPhotoQueueChanged();
  } catch {
    /* unreachable: not the same as signed out */
  }
}

/** Mark all failed/backing-off photos for an immediate retry, then drain. */
export async function retryFailedPhotos(): Promise<PhotoDrainResult> {
  try {
    await resetFailedPhotos(idbPhotoStore);
    await resetFailedOps(idbOpStore);
  } catch {
    /* ignore */
  }
  return drainPendingPhotos({ ignoreBackoff: true });
}

export async function discardOfflinePhoto(id: string): Promise<void> {
  await clearPhoto(id);
  notifyPhotoQueueChanged();
}

let draining: Promise<PhotoDrainResult> | null = null;

export function isDrainingPhotos(): boolean {
  return draining !== null;
}

/**
 * Drain queued field photos through the SAME pipeline the online
 * AttachmentUploader uses (signed upload URL -> PUT -> register), keyed by
 * the photo's client id so a retry never duplicates. Single-flight; never
 * throws. Photos are deleted from IndexedDB only after the server confirms.
 */
export function drainPendingPhotos(
  opts: { ignoreBackoff?: boolean } = {},
): Promise<PhotoDrainResult> {
  if (draining) return draining;
  const run = async (): Promise<PhotoDrainResult> => {
    if (!isBrowser()) return { uploaded: 0, failed: 0, remaining: 0 };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return {
        uploaded: 0,
        failed: 0,
        remaining: (await getPhotoQueueSummary()).total,
      };
    }
    notifyPhotoQueueChanged();
    const r = { uploaded: 0, failed: 0, skipped: 0 };
    try {
      const { uploadQueuedPhoto } = await import("./photo-upload-client");
      // Ops first (answers, creates), then photos, then ops again so a queued
      // completion goes last once everything it depends on has been confirmed.
      for (let round = 0; round < 3; round++) {
        let opsSynced = 0;
        if ((await listFieldOps()).length > 0) {
          const { handleFieldOp } = await import("./field-op-handlers");
          const o = await drainFieldOps({
            store: idbOpStore,
            handler: handleFieldOp,
            pendingPhotoGroups: async () => (await getPendingPhotos()).map((p) => p.metadata.group).filter((g): g is string => !!g),
            ignoreBackoff: opts.ignoreBackoff,
          });
          opsSynced = o.synced;
          r.failed += o.failed;
        }
        const ph = await drainPhotoQueue<OfflinePhoto>({
          store: idbPhotoStore,
          upload: (p): Promise<UploadOutcome> => uploadQueuedPhoto(p),
          ignoreBackoff: opts.ignoreBackoff,
        });
        r.uploaded += ph.uploaded + opsSynced;
        r.failed += ph.failed;
        r.skipped += ph.skipped;
        if (opsSynced === 0 && ph.uploaded === 0) break;
      }
    } catch {
      /* IndexedDB unavailable */
    }
    if (r.failed > 0 || r.skipped > 0) await refreshQueueViewer();
    const summary = await getPhotoQueueSummary();
    notifyPhotoQueueChanged();
    return { uploaded: r.uploaded, failed: r.failed, remaining: summary.total };
  };
  // One drain at a time across every open tab, so two tabs never send the same
  // item at once or send a later one ahead of it.
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  const locked = async (): Promise<PhotoDrainResult> =>
    locks ? await locks.request("arconique-field-drain", run) : await run();
  draining = locked().finally(() => {
    draining = null;
  });
  return draining;
}

/**
 * Request a one-shot background sync from the SW. Falls back to
 * resolved Promise if the API isn't available so callers don't have
 * to feature-detect.
 */
export async function requestBackgroundSync(): Promise<void> {
  if (!isBrowser() || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const syncReg = (reg as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    }).sync;
    if (syncReg) {
      await syncReg.register("sync-offline-queue");
      await syncReg.register("sync-offline-photos");
    }
  } catch {
    // Background Sync unsupported — caller should fall through to immediate POST.
  }
}
