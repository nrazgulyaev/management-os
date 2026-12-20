import {
  MAX_RESPONSE_BYTES,
  extractJsonRpcMessages,
  initializeRequest,
  parseToolText,
  pickResult,
  toolCallRequest,
  toolResultText,
  type ParsedMetric,
} from "./mcp-pure";
import type { BaliArea } from "./areas-pure";

/**
 * Market Map MCP client (optional, env-gated: MARKET_MAP_MCP_URL).
 * UNVERIFIED AGAINST THE LIVE ENDPOINT — see mcp-pure.ts for the assumptions.
 * Everything fails soft: errors come back as strings, nothing throws.
 */

export const MARKET_SIGNAL_SOURCE = "market_map";
const DEFAULT_TIMEOUT_MS = 8000;
const AREA_TOOL = "villa_rent_market";

export function marketSignalUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const u = env.MARKET_MAP_MCP_URL?.trim();
  if (!u) return null;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

async function readCapped(res: Response): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw new Error("response too large");
  if (!res.body) {
    const t = await res.text();
    if (t.length > MAX_RESPONSE_BYTES) throw new Error("response too large");
    return t;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("response too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function rpc(
  url: string,
  body: unknown,
  sessionId: string | null,
  timeoutMs: number,
): Promise<{ text: string; sessionId: string | null }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await globalThis.fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      },
      body: JSON.stringify(body),
      signal: ctl.signal,
      redirect: "error",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await readCapped(res);
    return { text, sessionId: res.headers.get("mcp-session-id") ?? sessionId };
  } finally {
    clearTimeout(timer);
  }
}

export type AreaFetch = { area: BaliArea; metrics: ParsedMetric[]; raw: string };
export type FetchAreasResult = { ok: boolean; areas: AreaFetch[]; errors: string[] };

/** initialize -> tools/call(villa_rent_market, {area}) per area. Never throws. */
export async function fetchAreaSignals(
  url: string,
  areas: readonly BaliArea[],
  opts: { timeoutMs?: number } = {},
): Promise<FetchAreasResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const errors: string[] = [];
  const out: AreaFetch[] = [];
  let sessionId: string | null = null;
  try {
    const init = await rpc(url, initializeRequest(1), null, timeoutMs);
    sessionId = init.sessionId;
    if (!pickResult(extractJsonRpcMessages(init.text), 1)) {
      return { ok: false, areas: [], errors: ["initialize: no result"] };
    }
    // Best-effort initialized notification (spec); failure is not fatal.
    await rpc(url, { jsonrpc: "2.0", method: "notifications/initialized" }, sessionId, timeoutMs).catch(() => undefined);
  } catch (e) {
    return { ok: false, areas: [], errors: [`initialize: ${msg(e)}`] };
  }
  let id = 10;
  for (const area of areas) {
    try {
      const r = await rpc(url, toolCallRequest(id, AREA_TOOL, { area }), sessionId, timeoutMs);
      const result = pickResult(extractJsonRpcMessages(r.text), id);
      id += 1;
      if (!result) {
        errors.push(`${area}: no result`);
        continue;
      }
      if (result.isError === true) {
        errors.push(`${area}: tool error`);
        continue;
      }
      const parsed = parseToolText(toolResultText(result));
      if (parsed.metrics.length === 0) {
        errors.push(`${area}: no numeric metrics`);
        continue;
      }
      out.push({ area, metrics: parsed.metrics, raw: parsed.raw });
    } catch (e) {
      id += 1;
      errors.push(`${area}: ${msg(e)}`);
    }
  }
  return { ok: out.length > 0, areas: out, errors };
}

function msg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return (m.includes("abort") ? "timeout" : m).slice(0, 120);
}
