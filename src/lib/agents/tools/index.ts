import "server-only";

/**
 * Barrel for agent tool access. Tool definitions are in the shared registry
 * (src/lib/ai/tools); no side-effect registration is needed any more.
 */
export {
  getToolsForAgent,
  listRegisteredToolNames,
  AGENT_TOOL_ACCESS,
  type AgentExecutionContext,
} from "./registry";
