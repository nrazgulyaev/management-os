/**
 * Database error helpers.
 *
 * drizzle-orm ≥ 0.44 wraps every driver error in `DrizzleQueryError`
 * ("Failed query: <sql>\nparams: <params>") and puts the postgres-js error
 * — the one carrying `code` ("23505"), `constraint_name` and the real
 * message ("duplicate key value violates unique constraint …") — in
 * `.cause`. Code that sniffed `err.message` for "unique" / "duplicate key" /
 * "23505", or read `err.code`, silently stopped matching after the upgrade.
 * The worst case was the job lock (`acquireJobLock`): its "row already
 * exists" branch never fired, so every cron after a job's first run threw —
 * no scheduled job has completed since 2026-06-11 (PLAT-1).
 *
 * Not "server-only": pure helpers, imported by tests.
 */

type PgLike = { code?: unknown; message?: unknown; constraint_name?: unknown; constraint?: unknown };

/** The innermost error in the `.cause` chain that carries a SQLSTATE code. */
export function pgErrorOf(err: unknown): PgLike | null {
  let cur: unknown = err;
  for (let depth = 0; cur && depth < 8; depth += 1) {
    const code = (cur as PgLike).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return cur as PgLike;
    cur = (cur as { cause?: unknown }).cause;
  }
  return null;
}

/** SQLSTATE of the underlying postgres error, or null. */
export function pgErrorCode(err: unknown): string | null {
  const code = pgErrorOf(err)?.code;
  return typeof code === "string" ? code : null;
}

/** Unique-constraint violation (SQLSTATE 23505), optionally on a named constraint. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const pg = pgErrorOf(err);
  if (pg) {
    if (pg.code !== "23505") return false;
    if (!constraint) return true;
    const name = pg.constraint_name ?? pg.constraint;
    return name === constraint || String(pg.message ?? "").includes(constraint);
  }
  // No coded error in the chain (e.g. a hand-built Error) — fall back to text.
  const text = dbErrorText(err);
  return /duplicate key value|23505/i.test(text) && (!constraint || text.includes(constraint));
}

/**
 * Human-readable text for a DB error: the underlying postgres message plus
 * its SQLSTATE (e.g. `duplicate key value violates unique constraint
 * "projects_slug_key" (SQLSTATE 23505)`), never the wrapper's SQL + params.
 * Falls back to the plain message for non-DB errors.
 */
export function dbErrorText(err: unknown): string {
  const pg = pgErrorOf(err);
  if (pg) {
    const msg = typeof pg.message === "string" ? pg.message : "Database error";
    return `${msg} (SQLSTATE ${String(pg.code)})`;
  }
  let cur: unknown = err;
  let innermost: unknown = err;
  for (let depth = 0; cur && depth < 8; depth += 1) {
    innermost = cur;
    cur = (cur as { cause?: unknown }).cause;
  }
  if (innermost instanceof Error) return innermost.message;
  return String(innermost ?? "Unknown error");
}
