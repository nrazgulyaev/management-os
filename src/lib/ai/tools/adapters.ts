import "server-only";

import { tool as aiTool, type Tool } from "ai";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { listTools, getToolDefinition } from "./registry";
import { isDraftTool, runToolDefinition, type ToolContext } from "./core";

const READ_ONLY_HINTS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Draft tools write (a pending draft) but never destructively; same key = same draft. */
const DRAFT_HINTS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** MCP surface: register every tool the principal may see on the server. */
export function registerRegistryOnMcp(server: McpServer, ctx: ToolContext) {
  for (const def of listTools(ctx)) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        ...(Object.keys(def.inputShape).length ? { inputSchema: def.inputShape } : {}),
        annotations: isDraftTool(def) ? DRAFT_HINTS : READ_ONLY_HINTS,
      },
      (async (args: unknown): Promise<CallToolResult> => {
        const r = await runToolDefinition(def, ctx, args);
        return r.ok
          ? { content: [{ type: "text", text: r.text }] }
          : { isError: true, content: [{ type: "text", text: r.text }] };
      }) as never,
    );
  }
}

/**
 * In-app surface (Vercel AI SDK): build `Record<name, Tool>` for the given
 * names. Names the principal may not use are dropped. Failures are returned to
 * the model as `{ error }` instead of throwing, so one bad call cannot kill a run.
 */
export function toAiSdkTools(ctx: ToolContext, names: ReadonlyArray<string>): Record<string, Tool> {
  const out: Record<string, Tool> = {};
  for (const name of names) {
    const def = getToolDefinition(name);
    if (!def) {
      console.warn(`[ai-tools] '${name}' requested but not in the registry — skipping`);
      continue;
    }
    if (!listTools(ctx).includes(def)) continue;
    out[def.name] = aiTool({
      description: def.description,
      inputSchema: z.object(def.inputShape),
      execute: async (input: unknown) => {
        const r = await runToolDefinition(def, ctx, input);
        if (!r.ok) return { error: r.text };
        try {
          return JSON.parse(r.text);
        } catch {
          return { text: r.text };
        }
      },
    });
  }
  return out;
}
