/**
 * Prompt 113 — Lightweight structured logger.
 *
 * Replaces ad-hoc `console.log` in cron handlers, server actions, and
 * job runners.  Easy to swap for Sentry / Logtail later — every log
 * call already produces a structured object.
 *
 * Pure — no DB.  Safe to import everywhere.  Redacts known secret
 * fields before serialising.
 */

import * as Sentry from "@sentry/nextjs";

const REDACTED_KEYS = new Set([
  // Auth / token / secret-shaped keys.
  "password",
  "passwordCiphertext",
  "secret",
  "secretCiphertext",
  "secret_ciphertext",
  "totpSecret",
  "token",
  "tokenHash",
  "token_hash",
  "holdTokenHash",
  "hold_token_hash",
  "providerSessionId",
  "provider_session_id",
  "providerPaymentId",
  "providerAccountId",
  "webhookPayload",
  "webhook_payload",
  "configPrivateEncrypted",
  "authorization",
  "Authorization",
  "x-api-key",
  "apiKey",
  // Guest contact fields that must not appear in logs.
  "guestEmail",
  "guest_email",
  "guestPhone",
  "guest_phone",
  "rawIp",
  "ip_address",
]);

const REDACTED_TOKEN = "[redacted]";

export interface LogFields {
  /** Identifier of the request / cron run / CLI invocation. */
  requestId?: string;
  /** Logical area (e.g. "cron.notifications-deliver"). */
  area?: string;
  /** Anything else relevant — secrets are redacted before output. */
  [key: string]: unknown;
}

export type LogLevel = "debug" | "info" | "warn" | "error";

function redactValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(redactValue);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k)) {
      out[k] = REDACTED_TOKEN;
    } else {
      out[k] = redactValue(v);
    }
  }
  return out;
}

function emit(level: LogLevel, message: string, fields?: LogFields): void {
  const env = process.env.NEXT_PUBLIC_APP_ENV ?? process.env.NODE_ENV ?? "development";
  const safeFields =
    fields !== undefined ? (redactValue(fields) as Record<string, unknown>) : {};
  const record = {
    level,
    message,
    env,
    timestamp: new Date().toISOString(),
    ...safeFields,
  };
  // Single line of JSON — easy for log shippers to ingest.
  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);

  // OBSERVABILITY-SPINE-H — forward to an external sink (Sentry / Logtail)
  // when a DSN is configured. No-op when unset, so local/dev/test stays
  // pure-stdout. Fire-and-forget: forwarding must never throw into the
  // caller's hot path, and must never replace the local console line.
  forwardToSink(level, record);
}

// -----------------------------------------------------------------------------
// OBSERVABILITY-SPINE-H — external sink forwarding (Sentry / Logtail).
//
// Both are HTTP-ingest shaped, so we keep this dependency-free: a single
// `fetch` to the configured ingest URL. The sink is selected purely from env
// at call time so an operator can wire it up by setting one var on Vercel
// without a redeploy of new code:
//
//   · Sentry         — via the @sentry/nextjs SDK (Sentry Logs).
//   · LOGTAIL_TOKEN  — Logtail (Better Stack) source token; POST the JSON
//                      record straight to the ingest host.
//
// When neither is set this is a no-op. We only forward `warn` + `error`
// (info/debug stay local) to keep the external bill + noise bounded.
// -----------------------------------------------------------------------------

function forwardToSink(level: LogLevel, record: Record<string, unknown>): void {
  // Only escalate warn/error to the external sink; info/debug stay local.
  if (level !== "warn" && level !== "error") return;
  // No global fetch (older Node, some test sandboxes) — skip silently.
  if (typeof fetch !== "function") return;

  const logtailToken = process.env.LOGTAIL_TOKEN ?? process.env.LOGTAIL_SOURCE_TOKEN;
  if (logtailToken) {
    const host = process.env.LOGTAIL_INGEST_HOST ?? "https://in.logtail.com";
    safeFetch(host, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${logtailToken}`,
      },
      body: JSON.stringify(record),
    });
  }

  // INT-2: Sentry goes through the SDK (initialised in src/instrumentation.ts)
  // as Sentry Logs, so warn/error lines sit next to the errors and traces of
  // the same request. No-op when the SDK is not initialised (tests, scripts).
  const message = typeof record.message === "string" ? record.message : "log";
  try {
    if (level === "error") Sentry.logger.error(message, record);
    else Sentry.logger.warn(message, record);
  } catch {
    /* swallow — logging must never throw */
  }
}

/**
 * Fire-and-forget POST. Swallows every error (network, abort, non-2xx) so a
 * misconfigured DSN or a flaky sink can never break the application path that
 * happened to log a line.
 */
function safeFetch(url: string, init: RequestInit): void {
  try {
    const result = fetch(url, { ...init, keepalive: true });
    if (result && typeof result.catch === "function") {
      result.catch(() => {
        /* swallow — logging must never throw */
      });
    }
  } catch {
    /* swallow — logging must never throw */
  }
}

/** Test seam — kept for callers; the Sentry sink no longer memoises state. */
export function __resetLoggerSinks(): void {}

export const logger = {
  debug(message: string, fields?: LogFields) {
    if (process.env.NEXT_PUBLIC_APP_ENV === "production") return;
    emit("debug", message, fields);
  },
  info(message: string, fields?: LogFields) {
    emit("info", message, fields);
  },
  warn(message: string, fields?: LogFields) {
    emit("warn", message, fields);
  },
  error(message: string, fields?: LogFields) {
    emit("error", message, fields);
  },
  /** Internal seam — exported so tests can verify the redaction list. */
  __redactValue: redactValue,
  __REDACTED_KEYS: REDACTED_KEYS,
};
