import "server-only";

import { TOOL_DEFINITIONS } from "./definitions";
import { DRAFT_TOOL_DEFINITIONS } from "./draft-definitions";
import {
  accessDenied,
  runToolDefinition,
  type AnyToolDefinition,
  type ToolContext,
  type ToolRunResult,
} from "./core";

/**
 * THE shared AI tool registry (read tools + separate draft tools), shared by the MCP connector (/api/mcp) and
 * the in-app copilot / scheduled agents. Add a tool in ./definitions.ts only.
 */

/** Old name -> current name. None needed yet; kept so renames never break MCP clients. */
export const TOOL_ALIASES: Readonly<Record<string, string>> = {};

/** Read tools first, then draft tools (separate kind, separate MCP scope). */
const ALL_DEFINITIONS: ReadonlyArray<AnyToolDefinition> = [...TOOL_DEFINITIONS, ...DRAFT_TOOL_DEFINITIONS];
const BY_NAME = new Map<string, AnyToolDefinition>(ALL_DEFINITIONS.map((d) => [d.name, d]));

export function getToolDefinition(name: string): AnyToolDefinition | undefined {
  return BY_NAME.get(TOOL_ALIASES[name] ?? name);
}

export function allToolDefinitions(): ReadonlyArray<AnyToolDefinition> {
  return ALL_DEFINITIONS;
}

/** Tools this principal may see (access check applied, so hidden != forbidden-at-call). */
export function listTools(ctx: ToolContext): AnyToolDefinition[] {
  return ALL_DEFINITIONS.filter((d) => accessDenied(d, ctx) === null);
}

export async function callTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolRunResult> {
  const def = getToolDefinition(name);
  if (!def) return { ok: false, text: `Unknown tool: ${name}`, truncated: false, code: "unknown_tool" };
  return runToolDefinition(def, ctx, input);
}
