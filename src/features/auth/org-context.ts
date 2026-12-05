// No "server-only" marker so the unit suite can exercise it; node:async_hooks
// already keeps it out of any client bundle.
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * SEC-3b — explicit organization scope for code that runs WITHOUT a user
 * session (cron jobs, provider webhooks).
 *
 * `requireOrgId()` used to fall back to the ARCONIQUE_DEFAULT org when no
 * session existed, so every scheduled job silently processed (and wrote
 * into) the internal org only, and any anonymous path that reached a
 * scoped reader read the internal org's data. The fallback is gone; a job
 * now states which org it is working for:
 *
 *   await runWithOrgContext(row.organizationId, () => doWork(row));
 *
 * Everything awaited inside `fn` — however deep — resolves
 * `requireOrgId()` to that org. Scopes nest; the innermost wins.
 */
const storage = new AsyncLocalStorage<{ organizationId: string }>();

export function runWithOrgContext<T>(
  organizationId: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!organizationId) {
    throw new Error("runWithOrgContext: organizationId is required");
  }
  return storage.run({ organizationId }, fn);
}

/** The org set by the nearest enclosing `runWithOrgContext`, if any. */
export function getScopedOrgId(): string | null {
  return storage.getStore()?.organizationId ?? null;
}
