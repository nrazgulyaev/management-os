import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { isConflictError } from "@/lib/development/client/field-op-pure";

/**
 * Idempotency for queued field ops. A receipt is claimed per (org, client op id)
 * BEFORE the effect runs; a replay returns the stored result instead of running
 * it again. Failed attempts release the claim so the user can retry. The unique
 * key is org-scoped: another org's identical op id is a different op.
 */
export type OpFail = { ok: false; error: string; retry?: boolean; conflict?: boolean; wrongUser?: boolean };
export type OpResult<T = object> = ({ ok: true; replayed?: boolean } & T) | OpFail;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
/** A pending claim older than this is a crashed attempt and may be taken over. */
const STALE_CLAIM_SECONDS = 120;

/** The op was queued by a different signed-in user on this device: do not run it. */
export function wrongUserFail(): OpFail {
  return { ok: false, error: "This change was saved by a different user on this device.", wrongUser: true };
}

export function withConflictFlag<T extends { ok: boolean }>(r: T): T | (T & { conflict: true }) {
  const e = (r as { error?: string }).error;
  return r.ok === false && typeof e === "string" && isConflictError(e) ? { ...r, conflict: true as const } : r;
}

export async function runIdempotentOp<T extends object>(args: {
  organizationId: string;
  actorUserId: string | null;
  clientOpId: string;
  kind: string;
  run: () => Promise<OpResult<T>>;
}): Promise<OpResult<T>> {
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured.", retry: true };
  const { organizationId: org, clientOpId, kind } = args;
  if (!isUuid(clientOpId)) return { ok: false, error: "Invalid operation id." };

  const claim = async (): Promise<boolean> =>
    rowsOf<{ id: string }>(
      await db.execute(sql`
        INSERT INTO field_op_receipts (organization_id, client_op_id, kind, actor_user_id)
        VALUES (${org}::uuid, ${clientOpId}::uuid, ${kind}, ${args.actorUserId}::uuid)
        ON CONFLICT (organization_id, client_op_id) DO NOTHING RETURNING id::text`),
    ).length > 0;

  let owned = await claim();
  if (!owned) {
    const [rec] = rowsOf<{ kind: string; status: string; result: unknown; age: number }>(
      await db.execute(sql`
        SELECT kind, status, result, EXTRACT(EPOCH FROM (now() - created_at))::int AS age
          FROM field_op_receipts WHERE organization_id = ${org}::uuid AND client_op_id = ${clientOpId}::uuid`),
    );
    if (!rec) return { ok: false, error: "Still processing, retrying.", retry: true };
    if (rec.kind !== kind) return { ok: false, error: "Operation id reused for a different action." };
    if (rec.status === "done") {
      const stored = (rec.result ?? {}) as Record<string, unknown>;
      return { ...stored, ok: true, replayed: true } as OpResult<T>;
    }
    if (rec.age < STALE_CLAIM_SECONDS) return { ok: false, error: "Still processing, retrying.", retry: true };
    // Crashed attempt: take over atomically (only one taker wins).
    const took = rowsOf<{ id: string }>(
      await db.execute(sql`
        UPDATE field_op_receipts SET created_at = now()
         WHERE organization_id = ${org}::uuid AND client_op_id = ${clientOpId}::uuid AND status = 'pending'
           AND created_at < now() - make_interval(secs => ${STALE_CLAIM_SECONDS}) RETURNING id::text`),
    );
    if (!took[0]) return { ok: false, error: "Still processing, retrying.", retry: true };
    owned = true;
  }

  const release = async () => {
    await db.execute(sql`
      DELETE FROM field_op_receipts
       WHERE organization_id = ${org}::uuid AND client_op_id = ${clientOpId}::uuid AND status = 'pending'`);
  };
  let result: OpResult<T>;
  try {
    result = await args.run();
  } catch (e) {
    await release().catch(() => undefined);
    throw e;
  }
  if (!result.ok) {
    await release().catch(() => undefined);
    return withConflictFlag(result);
  }
  const { replayed: _r, ...stored } = result as { replayed?: boolean } & Record<string, unknown>;
  void _r;
  await db.execute(sql`
    UPDATE field_op_receipts SET status = 'done', result = ${JSON.stringify(stored)}::jsonb, completed_at = now()
     WHERE organization_id = ${org}::uuid AND client_op_id = ${clientOpId}::uuid`);
  return result;
}
