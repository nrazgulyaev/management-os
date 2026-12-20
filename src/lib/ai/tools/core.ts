/**
 * Shared AI tool registry — pure core (no DB, no server-only) so it can be
 * unit-tested. Tool definitions live in ./definitions.ts; adapters for the MCP
 * server and the in-app AI SDK live in ./adapters.ts.
 *
 * Safety contract (docs/AI-WRITE-SAFETY.md):
 *  - every tool is READ-ONLY (`readOnly: true` is a literal type — a write tool
 *    cannot be declared);
 *  - the organization comes ONLY from the authenticated `ToolContext`; input
 *    schemas never carry an org/tenant id and unknown input keys are stripped;
 *  - each tool declares the MCP scope and/or app permissions it needs;
 *  - results are capped (MAX_RESULT_CHARS) before they reach a model.
 */
import { z, type ZodRawShape } from "zod";

export type ToolProduct = "mgmt" | "dev" | "both";
export type ToolSurface = "mcp" | "app";

/** Who is calling. MCP = API key / OAuth token scopes; user = signed-in app user; agent = scheduled agent run (allowlist-gated). */
export type ToolPrincipal =
  | { kind: "mcp"; scopes: string[] }
  | { kind: "user"; userId: string; hasPermission: (permission: string) => boolean }
  | { kind: "agent"; agentCode: string; userId: string };

export interface ToolContext {
  /** Server-resolved tenant. NEVER taken from tool input. */
  organizationId: string;
  principal: ToolPrincipal;
  /** Products enabled for the org; when set, tools of other products are hidden. */
  products?: ReadonlyArray<"mgmt" | "dev">;
  /** Digest-style tools: ISO date the agent is working "as of". */
  date?: string;
  timezone?: string;
  /** Optional audit hook, called once per tool call (never throws into the caller). */
  onCall?: (event: ToolCallEvent) => void;
}

export interface ToolCallEvent {
  tool: string;
  principalKind: ToolPrincipal["kind"];
  organizationId: string;
  ok: boolean;
  error?: string;
  truncated: boolean;
  durationMs: number;
}

export interface ToolDefinition<S extends ZodRawShape = ZodRawShape> {
  name: string;
  title: string;
  description: string;
  /** Zod raw shape of the input (no organization/tenant fields). */
  inputShape: S;
  product: ToolProduct;
  /** Where the tool is exposed. Default both. */
  surfaces?: ReadonlyArray<ToolSurface>;
  /** MCP scope required (default "mcp:read"; "*" scope also passes). */
  mcpScope?: string;
  /** App permissions the signed-in user needs (ALL of them). Empty = any internal user. */
  permissions?: ReadonlyArray<string>;
  readOnly: true;
  execute: (ctx: ToolContext, input: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}

export type AnyToolDefinition = ToolDefinition<ZodRawShape>;

export const MAX_RESULT_CHARS = 60_000;
export const DEFAULT_MCP_SCOPE = "mcp:read";

export class ToolError extends Error {
  constructor(
    readonly code: "unknown_tool" | "forbidden" | "invalid_input" | "failed",
    message: string,
  ) {
    super(message);
  }
}

export function productVisible(def: AnyToolDefinition, ctx: ToolContext): boolean {
  if (!ctx.products || def.product === "both") return true;
  return ctx.products.includes(def.product);
}

/** Returns null when allowed, else the reason. */
export function accessDenied(def: AnyToolDefinition, ctx: ToolContext): string | null {
  if (!productVisible(def, ctx)) return "This tool belongs to a product that is not enabled for the organization.";
  const p = ctx.principal;
  if (p.kind === "mcp") {
    if (def.surfaces && !def.surfaces.includes("mcp")) return "Tool is not available through the connector.";
    const need = def.mcpScope ?? DEFAULT_MCP_SCOPE;
    if (!p.scopes.includes("*") && !p.scopes.includes(need)) return `Missing scope: ${need}`;
    return null;
  }
  if (def.surfaces && !def.surfaces.includes("app")) return "Tool is not available in the app.";
  if (p.kind === "user") {
    for (const perm of def.permissions ?? []) {
      if (!p.hasPermission(perm)) return `Missing permission: ${perm}`;
    }
  }
  // kind "agent": gated by the per-agent allowlist at the call site.
  return null;
}

export function validateInput(def: AnyToolDefinition, raw: unknown): Record<string, unknown> {
  const parsed = z.object(def.inputShape).safeParse(raw ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    throw new ToolError("invalid_input", msg.slice(0, 400));
  }
  return parsed.data as Record<string, unknown>;
}

/**
 * JSON-serialise a result and cap it. Oversized array results are shortened
 * (keeping valid JSON) rather than cut mid-string.
 */
export function capResult(data: unknown, maxChars = MAX_RESULT_CHARS): { text: string; truncated: boolean } {
  const bigintSafe = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
  let text = JSON.stringify(data ?? null, bigintSafe) ?? "null";
  if (text.length <= maxChars) return { text, truncated: false };
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = { ...(data as Record<string, unknown>) };
    // Halve the largest array until it fits.
    for (let i = 0; i < 40; i++) {
      const arrKeys = Object.keys(obj).filter((k) => Array.isArray(obj[k]) && (obj[k] as unknown[]).length > 1);
      if (!arrKeys.length) break;
      const big = arrKeys.reduce((a, b) => ((obj[a] as unknown[]).length >= (obj[b] as unknown[]).length ? a : b));
      obj[big] = (obj[big] as unknown[]).slice(0, Math.ceil((obj[big] as unknown[]).length / 2));
      const next = JSON.stringify({ ...obj, truncated: true }, bigintSafe);
      if (next.length <= maxChars) return { text: next, truncated: true };
    }
  }
  text = JSON.stringify({ truncated: true, note: "Result too large; narrow the request.", preview: text.slice(0, 2000) });
  return { text, truncated: true };
}

export interface ToolRunResult {
  ok: boolean;
  /** JSON text (capped). On failure, a plain message. */
  text: string;
  truncated: boolean;
  code?: ToolError["code"];
}

/** Single execution path used by BOTH surfaces: access → validate → execute → cap → audit hook. */
export async function runToolDefinition(
  def: AnyToolDefinition,
  ctx: ToolContext,
  rawInput: unknown,
): Promise<ToolRunResult> {
  const started = Date.now();
  const emit = (r: ToolRunResult, error?: string) => {
    try {
      ctx.onCall?.({
        tool: def.name,
        principalKind: ctx.principal.kind,
        organizationId: ctx.organizationId,
        ok: r.ok,
        error,
        truncated: r.truncated,
        durationMs: Date.now() - started,
      });
    } catch {
      /* audit hook must never break a tool call */
    }
    return r;
  };
  const denied = accessDenied(def, ctx);
  if (denied) return emit({ ok: false, text: denied, truncated: false, code: "forbidden" }, denied);
  try {
    const input = validateInput(def, rawInput);
    const data = await def.execute(ctx, input as never);
    const { text, truncated } = capResult(data);
    return emit({ ok: true, text, truncated });
  } catch (err) {
    if (err instanceof ToolError) return emit({ ok: false, text: err.message, truncated: false, code: err.code }, err.message);
    console.error("[ai-tools] tool failed", def.name, err);
    const msg = "The query failed on the server. Try a narrower request.";
    return emit({ ok: false, text: msg, truncated: false, code: "failed" }, msg);
  }
}
