import "server-only";

import { allowDateParamsInRawSql } from "./date-serializers";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { createWatchedClient } from "./query-watchdog";
import { logger } from "@/lib/observability/logger";
import { env, isDbConfigured } from "@/lib/env";

export type DB = PostgresJsDatabase<typeof schema>;

declare global {
  // eslint-disable-next-line no-var
  var __arconique_pg__: ReturnType<typeof postgres> | undefined;
  // eslint-disable-next-line no-var
  var __arconique_db__: DB | undefined;
}

/**
 * Returns a Drizzle client when `DATABASE_URL` is configured. When the env
 * is missing we return `null` so services can fall back to mock data and
 * keep the marketing/demo experience usable without a backend.
 */
/**
 * PLAT-5 — client-side ceiling for one query (incl. waiting for a pooled
 * connection). Above the role's server-side statement_timeout (30s) so slow
 * statements still fail server-side first; anything longer is a stalled
 * connection, which otherwise hung the request to Vercel's 300s limit.
 */
const QUERY_WATCHDOG_MS = 45_000;
/** Don't recycle the pool more than once per window (a burst of stalls = one dead pool). */
const RECYCLE_DEBOUNCE_MS = 30_000;
let lastRecycleAt = 0;

function createPgClient(url: string): ReturnType<typeof postgres> {
  // DB-POOL-FANOUT-1 — DATABASE_URL is the Supabase transaction pooler
  // (Supavisor, :6543), so `prepare:false` is mandatory. The bounded-fan-out
  // helper (src/lib/db/map-pool.ts) caps how many of these `max:5`
  // connections a single render acquires.
  //   · connect_timeout — fail fast (10s) if the pooler won't hand out a
  //                       connection, instead of hanging the request.
  //   · max_lifetime    — recycle connections (30m).
  // Server-side statement_timeout is role-level (ALTER ROLE postgres SET
  // statement_timeout = '30s', verified 2026-12-06); Supavisor transaction
  // mode ignores startup-packet params, so it can't be set here.
  return postgres(url, {
    max: 5,
    prepare: false,
    idle_timeout: 30,
    connect_timeout: 10,
    max_lifetime: 60 * 30,
  });
}

/**
 * Replace a pool whose connection stalled. The old pool gets 5s to finish
 * healthy in-flight queries, then its sockets (including the dead one) are
 * destroyed. Drizzle's parser/serializer overrides live on `options` and are
 * copied so the new pool decodes exactly like the old one.
 */
function recyclePgClient(queryHead: string): void {
  const now = Date.now();
  const old = global.__arconique_pg__;
  logger.error("DB query stalled past watchdog; recycling connection pool", {
    area: "db.watchdog",
    query: queryHead,
    recycled: Boolean(old) && now - lastRecycleAt >= RECYCLE_DEBOUNCE_MS,
  });
  if (!old || !env.server.DATABASE_URL || now - lastRecycleAt < RECYCLE_DEBOUNCE_MS) return;
  lastRecycleAt = now;
  const next = createPgClient(env.server.DATABASE_URL);
  Object.assign(next.options.parsers, old.options.parsers);
  Object.assign(next.options.serializers, old.options.serializers);
  global.__arconique_pg__ = next;
  void old.end({ timeout: 5 }).catch(() => undefined);
}

export function getDb(): DB | null {
  if (!isDbConfigured()) return null;
  if (!env.server.DATABASE_URL) return null;

  if (!global.__arconique_pg__) {
    global.__arconique_pg__ = createPgClient(env.server.DATABASE_URL);
  }
  if (!global.__arconique_db__) {
    // PLAT-5: drizzle talks to a watched proxy that always forwards to the
    // CURRENT pool, so a stalled pool can be swapped without rebuilding db.
    const watched = createWatchedClient(() => global.__arconique_pg__!, {
      timeoutMs: QUERY_WATCHDOG_MS,
      onStall: ({ queryHead }) => recyclePgClient(queryHead),
    });
    global.__arconique_db__ = drizzle(watched, { schema });
    allowDateParamsInRawSql(global.__arconique_pg__);
  }
  return global.__arconique_db__;
}

/**
 * Returns a guaranteed client. Throws when not configured — used in tooling
 * (migrations, seed) where missing config is a real error.
 */
export function requireDb(): DB {
  const db = getDb();
  if (!db) {
    throw new Error(
      "Database is not configured. Set DATABASE_URL (and DIRECT_URL for migrations).",
    );
  }
  return db;
}

export { schema };

/**
 * SHAPE-FIX-1 — narrow helper for unpacking `db.execute(sql\`…\`)` results.
 *
 * Drizzle's runtime result shape varies by driver:
 *   · `postgres-js` (this project)  → returns a tagged `Array<Row>` directly
 *                                       (rows live at `result[0]`, `result[1]`, …)
 *   · `node-postgres` / `pg`         → returns `{ rows, rowCount, fields, … }`
 *
 * A lot of in-repo code was originally written against the `pg` shape and casts
 * `(result as unknown as { rows: ... }).rows ?? []`. With the `postgres-js`
 * driver `.rows` is `undefined` so that expression silently evaluates to `[]`
 * — the row IS returned by the DB, the JS code just drops it. The bug is
 * undetectable from a try/catch because nothing throws.
 *
 * `rowsOf<T>(result)` is the surgical accessor for the two sites this fix
 * lands at (vault.ts + ai-hub-cabinet-queries.ts). The wider codemod across
 * the remaining ~130 sites is tracked as DB-SHAPE-CODEMOD-1 (see backlog).
 */
export function rowsOf<T>(execResult: unknown): T[] {
  return Array.isArray(execResult) ? (execResult as T[]) : [];
}

export { allowDateParamsInRawSql };
