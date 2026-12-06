/**
 * PLAT-5 — client-side watchdog for postgres-js queries.
 *
 * Production evidence (Vercel logs, 2026-12-01…06): 37 requests ended in
 * "Task timed out after 300 seconds", clustered per instance — on 12-02
 * every Dev OS page, POST /login and Platform pages timed out for 40
 * minutes on one deployment. The database itself was not slow: the role
 * has `statement_timeout = 30s` and the slowest app statement in
 * pg_stat_statements is ~30 ms. A request can only outlive the server-side
 * timeout by waiting on the CLIENT side — for a pooled connection that never
 * frees up, or on a socket whose peer silently went away (a frozen/thawed
 * Fluid instance reusing connections the pooler already dropped). postgres-js
 * has no per-query timeout, so such a wait lasts until the platform kills
 * the function, and every later request on that instance queues behind the
 * same dead connections.
 *
 * The watchdog bounds every top-level query: when it has not settled within
 * `timeoutMs` (above the server's own 30 s, so genuine slow statements still
 * fail server-side first with 57014), it cancels the query, rejects with
 * DbQueryStallError and reports the stall so the owner can recycle the
 * connection pool (dropping the dead sockets) instead of staying poisoned.
 *
 * Pure module (no `server-only`) so it can be unit-tested with a fake client.
 */

export class DbQueryStallError extends Error {
  readonly code = "DB_QUERY_STALL";
  constructor(timeoutMs: number, queryHead: string) {
    super(
      `Database query did not complete within ${Math.round(timeoutMs / 1000)}s ` +
        `(connection stalled; pool recycled): ${queryHead}`,
    );
    this.name = "DbQueryStallError";
  }
}

/** The bits of a postgres-js PendingQuery the watchdog relies on. */
interface PendingQueryLike {
  then: (onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => unknown;
  cancel?: () => unknown;
}

export interface WatchdogOptions {
  timeoutMs: number;
  /** Called once per stalled query (after cancel). */
  onStall: (info: { queryHead: string; timeoutMs: number }) => void;
}

function headOf(query: unknown): string {
  return typeof query === "string" ? query.replace(/\s+/g, " ").trim().slice(0, 120) : "<query>";
}

/**
 * Patch a PendingQuery in place so awaiting it races a timer. The object
 * identity is kept because drizzle calls `.values()` on the returned query
 * (postgres-js mutates + returns `this`).
 */
export function guardPendingQuery<T extends PendingQueryLike>(
  query: T,
  queryText: unknown,
  opts: WatchdogOptions,
): T {
  const originalThen = query.then.bind(query);
  let settled: Promise<unknown> | null = null;
  const run = (): Promise<unknown> => {
    if (settled) return settled;
    settled = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try {
          query.cancel?.();
        } catch {
          /* cancelling a query on a dead socket may itself fail */
        }
        const queryHead = headOf(queryText);
        reject(new DbQueryStallError(opts.timeoutMs, queryHead));
        try {
          opts.onStall({ queryHead, timeoutMs: opts.timeoutMs });
        } catch {
          /* never let reporting break the caller */
        }
      }, opts.timeoutMs);
      // Deliberately NOT unref'd: the timer must fire even when nothing else
      // holds the event loop open. It is cleared as soon as the query settles.
      originalThen(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
    return settled;
  };
  (query as PendingQueryLike).then = (onFulfilled, onRejected) =>
    run().then(onFulfilled, onRejected);
  return query;
}

/**
 * Proxy a postgres-js `sql` client so every `unsafe()` call (the only entry
 * point drizzle's postgres-js session uses outside transactions) is guarded.
 * `getClient` is read on every access so the owner can swap in a fresh pool
 * after a stall without rebuilding the drizzle instance.
 */
export function createWatchedClient<C extends object>(
  getClient: () => C,
  opts: WatchdogOptions,
): C {
  return new Proxy(getClient(), {
    get(_target, prop) {
      const client = getClient() as Record<PropertyKey, unknown>;
      const value = client[prop];
      if (prop === "unsafe" && typeof value === "function") {
        return (query: unknown, ...rest: unknown[]) =>
          guardPendingQuery(
            (value as (...a: unknown[]) => PendingQueryLike).call(client, query, ...rest),
            query,
            opts,
          );
      }
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(client) : value;
    },
    apply(_target, thisArg, args) {
      return Reflect.apply(getClient() as unknown as (...a: unknown[]) => unknown, thisArg, args);
    },
  });
}
