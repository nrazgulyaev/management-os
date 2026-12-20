/**
 * Shared AI tool registry — pure core (no DB, no server-only) so it can be
 * unit-tested. Tool definitions live in ./definitions.ts; adapters for the MCP
 * server and the in-app AI SDK live in ./adapters.ts.
 *
 * Safety contract (docs/AI-WRITE-SAFETY.md):
 *  - READ tools are read-only (`readOnly: true` is a literal type);
 *  - the only way to write is a DRAFT tool (`kind: "draft"`, see below): it can
 *    only create a pending draft for a human to approve in the app, requires the
 *    separate `mcp:draft` scope (never implied by `*` or `mcp:read`), and runs
 *    preview -> confirm(payload hash) -> idempotency key. Scheduled agents
 *    can never call draft tools;
 *  - the organization comes ONLY from the authenticated `ToolContext`; input
 *    schemas never carry an org/tenant id and unknown input keys are stripped;
 *  - each tool declares the MCP scope and/or app permissions it needs;
 *  - results are capped (MAX_RESULT_CHARS) before they reach a model.
 */
import { createHash } from "node:crypto";
import { z, type ZodRawShape } from "zod";

export type ToolProduct = "mgmt" | "dev" | "both";
export type ToolSurface = "mcp" | "app";

/** Who is calling. MCP = API key / OAuth token scopes; user = signed-in app user; agent = scheduled agent run (allowlist-gated). */
export type ToolPrincipal =
  | { kind: "mcp"; scopes: string[] }
  | { kind: "user"; userId: string; hasPermission: (permission: string) => boolean }
  | { kind: "agent"; agentCode: string; userId: string };

/** Who is behind an MCP/app call, for the audit trail of draft tools. */
export interface ToolActor {
  via: "api_key" | "oauth" | "app";
  /** api key id / oauth grant id (never a secret). */
  ref?: string | null;
  /** Human principal when known (app user, OAuth grant user). */
  userId?: string | null;
}

export interface ToolContext {
  /** Server-resolved tenant. NEVER taken from tool input. */
  organizationId: string;
  principal: ToolPrincipal;
  /** Products enabled for the org; when set, tools of other products are hidden. */
  products?: ReadonlyArray<"mgmt" | "dev">;
  /** Digest-style tools: ISO date the agent is working "as of". */
  date?: string;
  timezone?: string;
  /** Draft tools: the principal behind the call (recorded on the draft + audit event). */
  actor?: ToolActor;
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
  kind?: "read";
  readOnly: true;
  execute: (ctx: ToolContext, input: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}

export type AnyReadToolDefinition = ToolDefinition<ZodRawShape>;

// ── Draft tools ─────────────────────────────────────────────────────────────

export const DRAFT_MCP_SCOPE = "mcp:draft";

/** Control fields every draft tool takes in addition to its domain fields. */
export const DRAFT_CONTROL_SHAPE = {
  idempotency_key: z
    .string()
    .min(8)
    .max(100)
    .regex(/^[A-Za-z0-9._:-]+$/, "Use letters, digits and . _ : -")
    .describe("Unique key for this draft (e.g. a UUID). Same key = same draft, never a duplicate."),
  confirm: z
    .boolean()
    .optional()
    .describe("false/omitted = preview only (nothing is written). true = create the draft; also send payload_hash from the preview."),
  payload_hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/, "payload_hash must come from the preview")
    .optional()
    .describe("The payload_hash returned by the preview. Required when confirm=true; a changed input is refused."),
} satisfies ZodRawShape;

export interface DraftPrepared {
  /** Normalised, ownership-checked payload that WOULD be stored. */
  payload: Record<string, unknown>;
  /** One line a human sees in the review queue. */
  summary: string;
}

export interface DraftRecord {
  id: string;
  payloadHash: string;
  status: string;
}

export interface DraftToolDefinition<S extends ZodRawShape = ZodRawShape> {
  kind: "draft";
  name: string;
  title: string;
  description: string;
  /** Domain fields + DRAFT_CONTROL_SHAPE (see defineDraftTool). */
  inputShape: S;
  product: ToolProduct;
  surfaces?: ReadonlyArray<ToolSurface>;
  mcpScope: typeof DRAFT_MCP_SCOPE;
  /** App permissions the signed-in user needs; MUST be non-empty for a draft tool. */
  permissions: ReadonlyArray<string>;
  readOnly: false;
  /** Review-queue kind, e.g. maintenance_ticket. */
  draftKind: string;
  /** Validate input + ownership-check every id, return what would be stored. MUST NOT write. */
  prepare: (ctx: ToolContext, input: Record<string, unknown>) => Promise<DraftPrepared>;
  /** Existing draft for this (org, key), if any. */
  lookup: (ctx: ToolContext, key: string) => Promise<DraftRecord | null>;
  /** Insert the pending draft (+ audit). `created=false` if a concurrent call won the unique key. */
  commit: (
    ctx: ToolContext,
    args: { key: string; hash: string; payload: Record<string, unknown>; summary: string },
  ) => Promise<{ id: string; created: boolean; payloadHash?: string }>;
}

export type AnyDraftToolDefinition = DraftToolDefinition<ZodRawShape>;
export type AnyToolDefinition = AnyReadToolDefinition | AnyDraftToolDefinition;

export function isDraftTool(def: AnyToolDefinition): def is AnyDraftToolDefinition {
  return def.kind === "draft";
}

/** Declare a draft tool: adds the control fields to the domain input shape. */
export function defineDraftTool<S extends ZodRawShape>(
  def: Omit<AnyDraftToolDefinition, "inputShape" | "kind" | "readOnly" | "mcpScope"> & { inputShape: S },
): AnyDraftToolDefinition {
  if (!def.permissions.length) throw new Error(`draft tool ${def.name} must declare permissions`);
  return {
    ...def,
    kind: "draft",
    readOnly: false,
    mcpScope: DRAFT_MCP_SCOPE,
    inputShape: { ...def.inputShape, ...DRAFT_CONTROL_SHAPE } as ZodRawShape,
  };
}

/** Deterministic JSON (sorted keys) so the same payload always hashes the same. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`;
}

/** The hash a confirm call must echo: binds the tool + the exact payload. */
export function draftPayloadHash(toolName: string, payload: Record<string, unknown>): string {
  return createHash("sha256").update(`${toolName}\n${stableStringify(payload)}`).digest("hex");
}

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
  const draft = isDraftTool(def);
  if (p.kind === "mcp") {
    if (def.surfaces && !def.surfaces.includes("mcp")) return "Tool is not available through the connector.";
    const need = def.mcpScope ?? DEFAULT_MCP_SCOPE;
    // Draft tools need the EXPLICIT scope; the wildcard never grants write-ish tools.
    if (draft ? !p.scopes.includes(need) : !p.scopes.includes("*") && !p.scopes.includes(need)) return `Missing scope: ${need}`;
    return null;
  }
  // Scheduled agents never create drafts.
  if (draft && p.kind === "agent") return "Draft tools are not available to scheduled agents.";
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
    const data = isDraftTool(def) ? await runDraft(def, ctx, input) : await def.execute(ctx, input as never);
    const { text, truncated } = capResult(data);
    return emit({ ok: true, text, truncated });
  } catch (err) {
    if (err instanceof ToolError) return emit({ ok: false, text: err.message, truncated: false, code: err.code }, err.message);
    console.error("[ai-tools] tool failed", def.name, err);
    const msg = "The query failed on the server. Try a narrower request.";
    return emit({ ok: false, text: msg, truncated: false, code: "failed" }, msg);
  }
}

/**
 * Draft-tool state machine (docs/AI-WRITE-SAFETY.md rule 4):
 *  1. prepare()  — validate + ownership-check, compute the exact payload and its hash. No write.
 *  2. confirm!=true  -> return the preview + payload_hash. Nothing is stored.
 *  3. confirm==true  -> payload_hash must equal the recomputed hash (else refused),
 *     the idempotency key is looked up first: same key + same hash = replay of the
 *     same draft (no duplicate); same key + different hash = refused.
 */
async function runDraft(
  def: AnyDraftToolDefinition,
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<unknown> {
  const { idempotency_key: key, confirm, payload_hash: sentHash, ...domain } = input as {
    idempotency_key: string;
    confirm?: boolean;
    payload_hash?: string;
  } & Record<string, unknown>;
  const prepared = await def.prepare(ctx, domain);
  const hash = draftPayloadHash(def.name, prepared.payload);
  const existing = await def.lookup(ctx, key);
  if (existing && existing.payloadHash !== hash) {
    throw new ToolError(
      "invalid_input",
      "This idempotency_key was already used for a different draft. Use a new key for new content.",
    );
  }
  if (confirm !== true) {
    return {
      mode: "preview",
      written: false,
      tool: def.name,
      summary: prepared.summary,
      would_create: { kind: def.draftKind, status: "pending_review", payload: prepared.payload },
      payload_hash: hash,
      idempotency_key: key,
      already_exists: existing ? { draft_id: existing.id, status: existing.status } : undefined,
      next_step: existing
        ? "A draft with this key already exists; confirming again is a no-op."
        : "Nothing has been created. To create this draft call the tool again with the same inputs, the same idempotency_key, confirm=true and this payload_hash. A human still has to approve it in the app.",
    };
  }
  if (sentHash !== hash) {
    throw new ToolError(
      "invalid_input",
      "payload_hash does not match. Run the preview again and confirm with the hash it returns (inputs must be unchanged).",
    );
  }
  if (existing) {
    return { mode: "replayed", written: false, draft_id: existing.id, status: existing.status, note: "Same idempotency_key: no new draft was created." };
  }
  const r = await def.commit(ctx, { key, hash, payload: prepared.payload, summary: prepared.summary });
  if (!r.created) {
    if (r.payloadHash && r.payloadHash !== hash) {
      throw new ToolError("invalid_input", "This idempotency_key was already used for a different draft.");
    }
    return { mode: "replayed", written: false, draft_id: r.id, note: "Same idempotency_key: no new draft was created." };
  }
  return {
    mode: "created",
    written: true,
    draft_id: r.id,
    status: "pending_review",
    note: "Draft saved. It has NOT been applied or sent: a person must review and approve it in Arconique OS (AI drafts).",
  };
}
