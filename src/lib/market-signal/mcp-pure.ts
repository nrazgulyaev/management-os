/**
 * Market Map MCP client — pure parts (request building + defensive parsing).
 *
 * UNVERIFIED AGAINST THE LIVE ENDPOINT. Assumptions taken only from the
 * benchmark doc (docs/benchmarks/claude-plugins-2026-12/plugins-devsales.md):
 *   - MCP over HTTP, JSON-RPC 2.0, public, no key;
 *   - a tool `villa_rent_market(area)` exists (5 tools total);
 *   - the tool result is MCP `result.content[].text`, most likely JSON text.
 * We do NOT know the field names, so parsing is shape-agnostic: it flattens
 * every finite number in the returned JSON (depth <= 3) into
 * `metric path -> value`. If the server answers differently the result is
 * simply "no metrics" and the caller records nothing — it never throws.
 */

export const MAX_RESPONSE_BYTES = 256 * 1024;
export const MAX_METRICS_PER_AREA = 40;
export const MAX_RAW_CHARS = 8000;
export const MAX_METRIC_NAME = 80;

export type ParsedMetric = { metric: string; value: number };

/** JSON-RPC bodies may come as plain JSON or as an SSE stream (`data: {...}`). */
export function extractJsonRpcMessages(body: string): unknown[] {
  const text = body.trim();
  if (!text) return [];
  const out: unknown[] = [];
  const tryParse = (s: string) => {
    try {
      out.push(JSON.parse(s));
    } catch {
      /* ignore garbage */
    }
  };
  if (text.startsWith("{") || text.startsWith("[")) {
    tryParse(text);
    return out.flatMap((m) => (Array.isArray(m) ? m : [m]));
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("data:")) tryParse(line.slice(5).trim());
  }
  return out;
}

/** The `result` of the first JSON-RPC response with a given id (or any result). */
export function pickResult(messages: unknown[], id?: number): Record<string, unknown> | null {
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const r = m as { id?: unknown; result?: unknown; error?: unknown };
    if (r.error) continue;
    if (id !== undefined && r.id !== id) continue;
    if (r.result && typeof r.result === "object") return r.result as Record<string, unknown>;
  }
  return null;
}

/** Text blocks of an MCP tool result, joined. */
export function toolResultText(result: Record<string, unknown> | null): string {
  if (!result) return "";
  const content = result.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((c) => (c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string" ? (c as { text: string }).text : ""))
    .filter(Boolean)
    .join("\n");
}

function cleanName(s: string): string {
  return s
    .replace(/[^A-Za-z0-9_.\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, MAX_METRIC_NAME);
}

/** Flatten finite numbers (depth <= 3) of a JSON value into metrics. */
export function flattenNumericMetrics(value: unknown, max = MAX_METRICS_PER_AREA): ParsedMetric[] {
  const out: ParsedMetric[] = [];
  const walk = (v: unknown, path: string, depth: number) => {
    if (out.length >= max) return;
    if (typeof v === "number") {
      if (Number.isFinite(v) && Math.abs(v) < 1e15 && path) out.push({ metric: cleanName(path), value: v });
      return;
    }
    if (depth >= 3 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.slice(0, 10).forEach((x, i) => walk(x, `${path}.${i}`, depth + 1));
      return;
    }
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 60)) {
      walk(x, path ? `${path}.${k}` : k, depth + 1);
    }
  };
  walk(value, "", 0);
  // dedupe names (cleanName can collide)
  const seen = new Set<string>();
  return out.filter((m) => m.metric && !seen.has(m.metric) && seen.add(m.metric));
}

/** Parse the text of a tool result: JSON when possible, else no metrics. */
export function parseToolText(text: string): { metrics: ParsedMetric[]; raw: string } {
  const raw = text.slice(0, MAX_RAW_CHARS);
  if (!text) return { metrics: [], raw };
  try {
    return { metrics: flattenNumericMetrics(JSON.parse(text)), raw };
  } catch {
    return { metrics: [], raw };
  }
}

export function initializeRequest(id = 1) {
  return {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "arconique-market-signal", version: "1.0" },
    },
  };
}

export function toolCallRequest(id: number, name: string, args: Record<string, unknown>) {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } };
}
