import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticateApiRequest, logApiRequest } from "@/lib/development/server/api/api-auth";
import { getDb, rowsOf } from "@/lib/db/client";
import { sql } from "drizzle-orm";
import { PartnerApiError, errorBody, zodDetails, type PartnerErrorCode } from "./pure";

export interface PartnerCtx {
  req: Request;
  organizationId: string;
  apiKeyId: string;
  scopes: string[];
  requestId: string;
}

function json(status: number, body: unknown, requestId: string, extra?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-request-id": requestId,
      ...extra,
    },
  });
}

export const todayUtc = () => new Date().toISOString().slice(0, 10);

/**
 * One wrapper for every partner endpoint: authenticate (explicit scope, `*` refused by scopeAllowed),
 * run the handler, map errors to the JSON envelope, and write api_request_log.
 * `anyOf` lets an endpoint accept several scopes (first match wins).
 */
export async function partnerEndpoint(
  req: Request,
  opts: { endpoint: string; scopes: string[] },
  handler: (ctx: PartnerCtx) => Promise<{ status?: number; body: unknown; headers?: Record<string, string> }>,
): Promise<Response> {
  const started = Date.now();
  const requestId = randomUUID();
  const header = req.headers.get("authorization");

  let auth = await authenticateApiRequest({ authorizationHeader: header, requiredScope: opts.scopes[0] });
  for (let i = 1; !auth.ok && auth.status === 403 && i < opts.scopes.length; i++) {
    auth = await authenticateApiRequest({ authorizationHeader: header, requiredScope: opts.scopes[i] });
  }
  if (!auth.ok) {
    const code: PartnerErrorCode = auth.status === 401 ? "unauthorized" : auth.status === 429 ? "rate_limited" : auth.status === 403 ? "forbidden" : "internal_error";
    const extra: Record<string, string> = {};
    if (auth.status === 401) extra["www-authenticate"] = 'Bearer realm="arconique-partner-api"';
    if (auth.retryAfterSeconds) extra["retry-after"] = String(auth.retryAfterSeconds);
    return json(auth.status, errorBody(code, auth.error, requestId), requestId, extra);
  }
  const ctx: PartnerCtx = { req, organizationId: auth.ctx.organizationId, apiKeyId: auth.ctx.apiKeyId, scopes: auth.ctx.scopes, requestId };

  let status = 200;
  let res: Response;
  let errMsg: string | undefined;
  try {
    const out = await handler(ctx);
    status = out.status ?? 200;
    res = json(status, out.body, requestId, out.headers);
  } catch (err) {
    if (err instanceof PartnerApiError) {
      status = err.status;
      errMsg = err.code;
      res = json(status, errorBody(err.code, err.message, requestId, err.details), requestId);
    } else if (err instanceof z.ZodError) {
      status = 400;
      errMsg = "invalid_request";
      res = json(400, errorBody("invalid_request", "Invalid request", requestId, zodDetails(err)), requestId);
    } else {
      console.error("[partner-api] unhandled", err);
      status = 500;
      errMsg = "internal_error";
      res = json(500, errorBody("internal_error", "Internal error", requestId), requestId);
    }
  }

  void logApiRequest({
    apiKeyId: ctx.apiKeyId,
    organizationId: ctx.organizationId,
    method: req.method,
    endpoint: opts.endpoint,
    statusCode: status,
    durationMs: Date.now() - started,
    errorMessage: errMsg,
    userAgent: req.headers.get("user-agent") ?? undefined,
  }).catch(() => undefined);
  return res;
}

export async function apiKeyLast4(apiKeyId: string, organizationId: string): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const r = rowsOf<{ key_last_4: string }>(
    await db.execute(sql`SELECT key_last_4 FROM api_keys WHERE id = ${apiKeyId}::uuid AND organization_id = ${organizationId}::uuid LIMIT 1`),
  );
  return r[0]?.key_last_4 ?? null;
}

export function queryObject(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  new URL(req.url).searchParams.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}
