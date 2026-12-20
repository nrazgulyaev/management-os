import "server-only";

/**
 * In-app agent tool access. Tool DEFINITIONS and execution live in the shared
 * read-only registry (src/lib/ai/tools/**, also used by the MCP connector);
 * this module only decides WHICH registry tools each agent_code may use and
 * adapts them to the AI SDK.
 *
 * Per-agent allowlist: `AGENT_TOOL_ACCESS` maps agent_code -> permitted tool
 * names. Adding a tool to the registry does NOT make it callable by every
 * agent. Agents with no entry get no tools. Draft tools (kind "draft") are
 * never listed here: they are MCP / explicit-confirm only.
 */

import type { Tool } from "ai";
import { toAiSdkTools } from "@/lib/ai/tools/adapters";
import { allToolDefinitions } from "@/lib/ai/tools/registry";
import type { ToolContext } from "@/lib/ai/tools/core";

export interface AgentExecutionContext {
  /** Organization the agent is operating for (server-resolved). */
  orgId: string;
  /** App user id (the digest recipient OR the chat-initiating user). */
  userId: string;
  /** ISO YYYY-MM-DD — the "as of" date the agent should query. */
  date?: string;
  /** IANA timezone of the recipient. */
  timezone?: string;
  /**
   * Chat path only: the signed-in user's permission check. When present the
   * per-tool app permissions are enforced for that user; scheduled runs (no
   * session) rely on the allowlist + the subscription gate instead.
   */
  hasPermission?: (permission: string) => boolean;
  /** Optional per-call audit hook (e.g. to record into agent_runs.metadata). */
  onToolCall?: ToolContext["onCall"];
}

export const AGENT_TOOL_ACCESS: Record<string, readonly string[]> = {
  daily_digest_mgmt: [
    "get_bookings_for_date",
    "get_financial_activity_for_date",
    "get_operational_incidents_for_date",
  ],
  daily_digest_dev: [
    "get_site_reports_for_date",
    "get_construction_expenses_for_date",
    "get_milestone_changes_for_date",
  ],
  // In-app CHAT agents (user-facing, /api/agents/[id]/query). READ tools only:
  // the chat UI has no preview + confirm step, so draft tools are never granted
  // here. Per-tool app permissions are enforced for the signed-in user
  // (toolContextFor -> principal "user"), so a user without finance.read cannot
  // reach list_payment_schedule through the chat. Degrades gracefully: with no
  // AI key / no entry the chat simply has no tools.
  tax_assistant: ["list_payment_schedule", "list_capital_calls", "list_units"],
};

export function listRegisteredToolNames(): string[] {
  return allToolDefinitions().map((d) => d.name).sort();
}

export function toolContextFor(agentCode: string, ctx: AgentExecutionContext): ToolContext {
  return {
    organizationId: ctx.orgId,
    principal: ctx.hasPermission
      ? { kind: "user", userId: ctx.userId, hasPermission: ctx.hasPermission }
      : { kind: "agent", agentCode, userId: ctx.userId },
    date: ctx.date,
    timezone: ctx.timezone,
    onCall: ctx.onToolCall,
  };
}

/** Per-run tool map for an agent. Empty object when the agent has no allowlist entry. */
export function getToolsForAgent(
  agentCode: string,
  ctx: AgentExecutionContext,
): Record<string, Tool> {
  const allowed = AGENT_TOOL_ACCESS[agentCode] ?? [];
  if (allowed.length === 0) return {};
  return toAiSdkTools(toolContextFor(agentCode, ctx), allowed);
}
