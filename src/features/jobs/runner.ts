import "server-only";

import { dbErrorText } from "@/lib/db/errors";
import { and, eq, lt, max } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  jobDefinitions,
  jobRunEvents,
  jobRuns,
} from "@/lib/db/schema/jobs";
import { recordAuditEvent } from "@/features/audit/services";
import { logger } from "@/lib/observability/logger";
import { findJobDefinition } from "./definitions";

export type TriggerType = "cron" | "manual" | "system" | "retry";
export type RunStatus =
  | "running"
  | "success"
  | "partial_success"
  | "failed"
  | "cancelled"
  | "skipped";

export interface JobRunHandle {
  id: string | null; // null when DB is unavailable
  jobKey: string;
  triggerType: TriggerType;
  startedAt: Date;
  /** Append a structured event to the run log. Falls back to `console.log`
   *  when DB is unavailable so dev runs are still observable. */
  event: (
    level: "debug" | "info" | "warning" | "error",
    message: string,
    metadata?: Record<string, unknown>,
  ) => Promise<void>;
}

/**
 * Open a new job run. Looks up the matching `job_definitions` row by key
 * (so manual / cron triggers see the same `job_definition_id`), inserts a
 * `running` row, and returns a handle the caller uses to log events.
 */
export async function startJobRun(
  jobKey: string,
  triggerType: TriggerType,
  createdBy: string | null = null,
): Promise<JobRunHandle> {
  const startedAt = new Date();
  const db = getDb();
  if (!db) {
    return {
      id: null,
      jobKey,
      triggerType,
      startedAt,
      async event(level, message, metadata) {
        console.log(`[job:${jobKey}] [${level}] ${message}`, metadata ?? "");
      },
    };
  }

  // Locate the job_definition row (may be null on a fresh DB before the
  // seeder has run — that's fine, the run still works).
  let jobDefinitionId: string | null = null;
  const [def] = await db
    .select({ id: jobDefinitions.id })
    .from(jobDefinitions)
    .where(eq(jobDefinitions.key, jobKey))
    .limit(1);
  jobDefinitionId = def?.id ?? null;

  await sweepAbandonedRuns(jobKey, startedAt);

  const [row] = await db
    .insert(jobRuns)
    .values({
      jobDefinitionId,
      jobKey,
      triggerType,
      status: "running",
      startedAt,
      createdBy,
    })
    .returning({ id: jobRuns.id });

  const id = row.id;
  return {
    id,
    jobKey,
    triggerType,
    startedAt,
    async event(level, message, metadata) {
      const dbInner = getDb();
      if (!dbInner) {
        console.log(`[job:${jobKey}] [${level}] ${message}`, metadata ?? "");
        return;
      }
      await dbInner.insert(jobRunEvents).values({
        jobRunId: id,
        level,
        message,
        metadata: metadata ?? null,
      });
    },
  };
}

export interface FinishOptions {
  status: RunStatus;
  summary?: string | null;
  metrics?: Record<string, unknown> | null;
  error?: string | null;
}

export async function finishJobRun(
  handle: JobRunHandle,
  opts: FinishOptions,
): Promise<void> {
  const finishedAt = new Date();
  const durationMs = finishedAt.getTime() - handle.startedAt.getTime();
  const db = getDb();
  if (!db || !handle.id) return;
  const values = {
    status: opts.status,
    finishedAt,
    durationMs,
    resultSummary: opts.summary ?? null,
    metrics: (opts.metrics ?? null) as typeof jobRuns.$inferInsert["metrics"],
    errorMessage: opts.error ?? null,
  };
  // The closing write is what keeps a run from staying 'running' forever.
  // A pooler hiccup (CONNECTION_DESTROYED / stalled query) used to lose it,
  // so retry a few times; getDb() is re-read in case the pool was recycled.
  const runId = handle.id;
  await withRetries(
    () =>
      (getDb() ?? db).update(jobRuns).set(values).where(eq(jobRuns.id, runId)),
    `finish ${handle.jobKey}`,
  );

  // Audit is secondary — never let it fail the run.
  try {
    await recordAuditEvent({
      actorUserId: null,
      action: `jobs.${handle.jobKey}.${opts.status}`,
      entityType: "job_run",
      entityId: handle.id,
      after: {
        triggerType: handle.triggerType,
        durationMs,
        summary: opts.summary ?? null,
      },
    });
  } catch (e) {
    logger.warn("job_run audit event failed", {
      area: "jobs.runner",
      jobKey: handle.jobKey,
      error: dbErrorText(e),
    });
  }
}

/** Runs older than this with no completion are treated as abandoned. */
export const ABANDONED_RUN_AFTER_MS = 30 * 60 * 1000;

/**
 * A run whose process died (function timeout, crash) or whose closing write
 * was lost stays 'running' forever. Before a new run of the same job starts,
 * close earlier runs of that job that are older than ABANDONED_RUN_AFTER_MS
 * (far beyond the function max duration and the 10-minute job lock).
 * Best-effort: never blocks the new run.
 */
export async function sweepAbandonedRuns(jobKey: string, now: Date): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  try {
    const cutoff = new Date(now.getTime() - ABANDONED_RUN_AFTER_MS);
    const rows = await db
      .update(jobRuns)
      .set({
        status: "failed",
        finishedAt: now,
        errorMessage:
          "abandoned: no completion was recorded (process ended or the closing write was lost)",
      })
      .where(
        and(
          eq(jobRuns.jobKey, jobKey),
          eq(jobRuns.status, "running"),
          lt(jobRuns.startedAt, cutoff),
        ),
      )
      .returning({ id: jobRuns.id });
    return rows.length;
  } catch (e) {
    logger.warn("abandoned job_runs sweep failed", {
      area: "jobs.runner",
      jobKey,
      error: dbErrorText(e),
    });
    return 0;
  }
}

async function withRetries<T>(fn: () => Promise<T>, label: string, attempts = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      logger.warn("job_runs write failed, retrying", {
        area: "jobs.runner",
        label,
        attempt: i + 1,
        error: dbErrorText(e),
      });
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

/** Event logging must never prevent a run from being closed. */
async function safeEvent(
  handle: JobRunHandle,
  level: "debug" | "info" | "warning" | "error",
  message: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  try {
    await handle.event(level, message, metadata);
  } catch (e) {
    logger.warn("job_run event write failed", {
      area: "jobs.runner",
      jobKey: handle.jobKey,
      error: dbErrorText(e),
    });
  }
}

export async function appendJobEvent(
  handle: JobRunHandle,
  level: "debug" | "info" | "warning" | "error",
  message: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  await handle.event(level, message, metadata);
}

export interface JobOutcome {
  status: RunStatus;
  summary: string;
  metrics: Record<string, unknown>;
  error?: string;
}

/**
 * High-level wrapper that starts a run, executes `fn`, and finishes the
 * run with the outcome `fn` reports. If `fn` throws, the wrapper finishes
 * the run as `failed` and re-throws so the cron route can return 500.
 */
export async function withJobRun(
  jobKey: string,
  triggerType: TriggerType,
  createdBy: string | null,
  fn: (handle: JobRunHandle) => Promise<JobOutcome>,
): Promise<{ jobRunId: string | null; outcome: JobOutcome }> {
  const def = findJobDefinition(jobKey);
  const handle = await startJobRun(jobKey, triggerType, createdBy);
  await safeEvent(handle, "info", def ? `Starting ${def.name}` : `Starting ${jobKey}`, {
    triggerType,
  });
  let outcome: JobOutcome;
  try {
    outcome = await fn(handle);
  } catch (e) {
    const message = dbErrorText(e); // underlying cause, not drizzle's "Failed query: …" wrapper
    logger.error("Job threw inside withJobRun", {
      area: "jobs.runner",
      jobKey,
      jobRunId: handle.id,
      error: message,
    });
    await safeEvent(handle, "error", `Job threw: ${message}`);
    await finishJobRun(handle, {
      status: "failed",
      summary: "uncaught error",
      error: message,
    }).catch((finishErr) => {
      // Keep the job's own error as the one surfaced; the sweep closes the run.
      logger.error("Could not close failed job run", {
        area: "jobs.runner",
        jobKey,
        jobRunId: handle.id,
        error: dbErrorText(finishErr),
      });
    });
    throw e;
  }
  // The job itself succeeded; a failure to record that is reported as the
  // finish error (not as a job failure that would be re-recorded).
  await finishJobRun(handle, {
    status: outcome.status,
    summary: outcome.summary,
    metrics: outcome.metrics,
    error: outcome.error ?? null,
  });
  await safeEvent(
    handle,
    outcome.status === "failed" ? "error" : "info",
    `Finished with status ${outcome.status}: ${outcome.summary}`,
    outcome.metrics,
  );
  return { jobRunId: handle.id, outcome };
}

/**
 * Latest job_runs.started_at across the platform (null when nothing has ever
 * run). Platform telemetry only — no tenant data. Backs the honest "Cron"
 * card on the integrations hub (PROD-7).
 */
export async function getLastScheduledJobRunAt(): Promise<Date | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db.select({ at: max(jobRuns.startedAt) }).from(jobRuns);
  return row?.at ? new Date(row.at) : null;
}
