/**
 * Offline field ops — pure ordering / dedupe / dependency logic (no IndexedDB,
 * no fetch, no DOM). The browser wiring lives in offline-queue.ts; a handler
 * (server-action caller) is injected so this is testable in node.
 *
 * Ops live in the SAME IndexedDB `queue` store as legacy actions (marked by
 * `kind`) and photos in the existing `photos` store; backoff + outcome types
 * come from photo-drain.ts. Rules:
 *  - ops run in `seq` order (monotonic per device, independent of the clock)
 *  - an op is removed only after the server confirmed it (idempotent by id)
 *  - `barrier` ops (create) block every LATER op of the same group until synced
 *  - status moves of one snag never overtake an earlier move still to be retried
 *  - transport failures (no signal, server down, session ended) never turn into
 *    a permanent failure: the op waits, however long it takes
 *  - `waitAll` ops (complete) additionally wait for every earlier op AND every
 *    pending photo of the group
 *  - a newer op with the same `coalesceKey` replaces an older unsent one
 *  - a permanent failure keeps the op (visible, retry / discard) and keeps
 *    blocking its dependants
 */
import { backoffMs, MAX_PHOTO_ATTEMPTS } from "./photo-drain";
import { errorText } from "@/lib/errors/user-error-pure";

export interface FieldOp {
  id: string;
  /** e.g. inspection.item | inspection.complete | punch.create | punch.transition */
  kind: string;
  /** Dependency group: inspection id, or the punch item's client id. */
  group: string;
  /** Session app-user id that queued it; the server refuses a different user. */
  owner: string;
  seq: number;
  payload: Record<string, unknown>;
  barrier?: boolean;
  waitAll?: boolean;
  coalesceKey?: string;
  createdAt: string;
  attempts?: number;
  nextAttemptAt?: string;
  failed?: boolean;
  conflict?: boolean;
  lastError?: string;
}

export type OpOutcome =
  | { kind: "ok" }
  | { kind: "retry"; reason: string; network?: boolean }
  | { kind: "permanent"; reason: string; conflict?: boolean }
  /** Not this user's op / not ready: leave untouched, no attempt counted. */
  | { kind: "skip" };

export interface OpStore {
  list(): Promise<FieldOp[]>;
  remove(id: string): Promise<void>;
  update(id: string, patch: Partial<FieldOp>): Promise<void>;
}

export function sortOps<T extends { seq: number; id: string }>(ops: T[]): T[] {
  return [...ops].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1));
}

/** Ids of earlier unsent ops that a new op supersedes (same coalesceKey, same owner). */
export function coalesceTargets(
  existing: FieldOp[],
  incoming: { coalesceKey?: string; owner: string; id: string },
): string[] {
  if (!incoming.coalesceKey) return [];
  return existing
    .filter((e) => e.id !== incoming.id && e.coalesceKey === incoming.coalesceKey && e.owner === incoming.owner && !e.failed)
    .map((e) => e.id);
}

export interface DrainOpsResult {
  synced: number;
  failed: number;
  skipped: number;
}

export async function drainFieldOps(opts: {
  store: OpStore;
  handler: (op: FieldOp) => Promise<OpOutcome>;
  /** Groups that still have photos waiting (gates waitAll ops). */
  pendingPhotoGroups?: () => Promise<Iterable<string>>;
  now?: () => number;
  ignoreBackoff?: boolean;
  maxAttempts?: number;
}): Promise<DrainOpsResult> {
  const now = opts.now ?? Date.now;
  const maxAttempts = opts.maxAttempts ?? MAX_PHOTO_ATTEMPTS;
  const res: DrainOpsResult = { synced: 0, failed: 0, skipped: 0 };
  const ops = sortOps(await opts.store.list());
  const photoGroups = new Set(opts.pendingPhotoGroups ? await opts.pendingPhotoGroups() : []);
  const groups = new Map<string, { blocked: boolean; unsynced: boolean; moveHeld: boolean }>();

  for (const op of ops) {
    const g = groups.get(op.group) ?? { blocked: false, unsynced: false, moveHeld: false };
    const isMove = op.kind === "punch.transition";
    groups.set(op.group, g);
    const markUnsynced = () => {
      g.unsynced = true;
      if (op.barrier) g.blocked = true;
      // A rejected move does not hold the next one; one that will be retried does.
      if (isMove && !op.failed) g.moveHeld = true;
    };
    const waiting =
      g.blocked ||
      (isMove && g.moveHeld) ||
      (op.waitAll && (g.unsynced || photoGroups.has(op.group))) ||
      op.failed ||
      (!opts.ignoreBackoff && op.nextAttemptAt && Date.parse(op.nextAttemptAt) > now());
    if (waiting) {
      res.skipped++;
      markUnsynced();
      continue;
    }
    let outcome: OpOutcome;
    try {
      outcome = await opts.handler(op);
    } catch (e) {
      outcome = { kind: "retry", reason: errorText(e, "Sync failed"), network: true };
    }
    if (outcome.kind === "ok") {
      await opts.store.remove(op.id);
      res.synced++;
      continue;
    }
    markUnsynced();
    if (outcome.kind === "permanent" && isMove) g.moveHeld = false;
    if (outcome.kind === "skip") {
      res.skipped++;
      continue;
    }
    const attempts = (op.attempts ?? 0) + 1;
    res.failed++;
    const network = outcome.kind === "retry" && outcome.network === true;
    if (outcome.kind === "permanent" || (!network && attempts >= maxAttempts)) {
      await opts.store.update(op.id, {
        attempts,
        failed: true,
        conflict: outcome.kind === "permanent" ? outcome.conflict === true : false,
        lastError: outcome.reason,
        nextAttemptAt: undefined,
      });
    } else {
      await opts.store.update(op.id, {
        attempts,
        lastError: outcome.reason,
        nextAttemptAt: new Date(now() + backoffMs(attempts)).toISOString(),
      });
    }
    // Offline / transport down: the remaining ops would only fail the same way.
    if (outcome.kind === "retry" && outcome.network) break;
  }
  return res;
}

/** Clear failed/backoff state so the next drain retries every op. */
export async function resetFailedOps(store: OpStore, group?: string): Promise<number> {
  let n = 0;
  for (const o of await store.list()) {
    if (group && o.group !== group) continue;
    if (o.failed || o.nextAttemptAt) {
      await store.update(o.id, { failed: false, conflict: false, attempts: 0, nextAttemptAt: undefined, lastError: undefined });
      n++;
    }
  }
  return n;
}

export interface GroupPhoto {
  id: string;
  failed?: boolean;
  lastError?: string;
  metadata: { group?: string; target?: string; targetId?: string; targetClientId?: string; owner?: string };
}

export interface GroupSummary {
  /** Items still on this device (ops + photos not yet confirmed). */
  waiting: number;
  failed: number;
  conflicts: string[];
  errors: string[];
  /** Item ids with something unsynced (for per-row badges). */
  pendingItemIds: Set<string>;
  completionQueued: boolean;
}

/**
 * One dependency group, or every group of a feature when `group` is "*"
 * (then `scope` names the feature: op kind prefix + photo target).
 */
export function summarizeGroup(
  group: string,
  ops: FieldOp[],
  photos: GroupPhoto[],
  owner?: string,
  scope?: { kindPrefix: string; photoTarget: string },
): GroupSummary {
  const all = group === "*";
  const mine = ops.filter(
    (o) => (all ? !!scope && o.kind.startsWith(scope.kindPrefix) : o.group === group) && (!owner || o.owner === owner),
  );
  const mp = photos.filter(
    (p) =>
      (all ? !!scope && p.metadata.target === scope.photoTarget && !!p.metadata.group : p.metadata.group === group) &&
      (!owner || !p.metadata.owner || p.metadata.owner === owner),
  );
  const failedOps = mine.filter((o) => o.failed);
  const failedPhotos = mp.filter((p) => p.failed);
  const pendingItemIds = new Set<string>();
  for (const o of mine) {
    const id = o.payload.itemId;
    if (typeof id === "string") pendingItemIds.add(id);
  }
  for (const p of mp) {
    const id = p.metadata.targetId ?? p.metadata.targetClientId;
    if (id) pendingItemIds.add(id);
  }
  return {
    waiting: mine.length + mp.length - failedOps.length - failedPhotos.length,
    failed: failedOps.length + failedPhotos.length,
    conflicts: failedOps.filter((o) => o.conflict && o.lastError).map((o) => o.lastError as string),
    errors: [...failedOps, ...failedPhotos].map((x) => x.lastError).filter((x): x is string => !!x),
    pendingItemIds,
    completionQueued: mine.some((o) => o.kind === "inspection.complete"),
  };
}

/** Overlay unsynced local answers/notes/photos onto server-rendered inspection items. */
export function overlayInspectionItems<T extends { id: string; result: string; note: string | null; hasPhoto: boolean }>(
  items: T[],
  ops: FieldOp[],
  photos: GroupPhoto[],
  inspectionId: string,
  owner?: string,
): T[] {
  const byItem = new Map<string, { result: string; note: string | null }>();
  for (const o of sortOps(ops)) {
    if (o.group !== inspectionId || o.kind !== "inspection.item" || (owner && o.owner !== owner)) continue;
    const p = o.payload as { itemId?: string; result?: string; note?: string | null };
    if (p.itemId && p.result) byItem.set(p.itemId, { result: p.result, note: p.note ?? null });
  }
  const withPhoto = new Set(photos.filter((p) => p.metadata.group === inspectionId).map((p) => p.metadata.targetId));
  return items.map((it) => {
    const o = byItem.get(it.id);
    const hp = withPhoto.has(it.id);
    if (!o && !hp) return it;
    return { ...it, ...(o ?? {}), hasPhoto: it.hasPhoto || hp };
  });
}

const CONFLICT_HINTS = ["already closed", "already completed", "was cancelled", "snag changed meanwhile"];
const PERMANENT_HINTS = [
  "not found", "invalid", "cannot move", "give a reason", "pick pass", "unsupported", "too large", "must be under",
  "saved by a different user", "every item is n/a", "photo required", "answer every", "still needs", "reused",
];

export function isConflictError(error: string): boolean {
  const e = error.toLowerCase();
  return CONFLICT_HINTS.some((h) => e.includes(h));
}

/** Map a server-action error string to an outcome (unknown text = retryable). */
export function classifyOpError(error: string, flags: { retry?: boolean; conflict?: boolean } = {}): OpOutcome {
  if (flags.retry) return { kind: "retry", reason: error };
  if (flags.conflict || isConflictError(error)) return { kind: "permanent", reason: error, conflict: true };
  const e = error.toLowerCase();
  if (PERMANENT_HINTS.some((h) => e.includes(h))) return { kind: "permanent", reason: error };
  return { kind: "retry", reason: error };
}

let seqCounter = 0;
/** Monotonic per-device sequence (survives clock skew within a session). */
export function nextSeq(lastSeen = 0): number {
  const base = Date.now() * 1000 + (seqCounter++ % 1000);
  return Math.max(base, lastSeen + 1);
}

/** Status a snag will have once its queued transitions are applied (for optimistic UI). */
export function effectiveStatus(base: string, ops: FieldOp[], group: string, owner?: string): string {
  let st = base;
  for (const o of sortOps(ops)) {
    if (o.group !== group || o.kind !== "punch.transition" || (owner && o.owner !== owner) || o.failed) continue;
    if (typeof o.payload.to === "string") st = o.payload.to;
  }
  return st;
}
