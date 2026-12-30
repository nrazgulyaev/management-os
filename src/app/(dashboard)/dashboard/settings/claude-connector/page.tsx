/**
 * Claude connector — Management OS settings.
 *
 * Setup for the read-only Arconique OS MCP connector (/api/mcp): create an
 * `mcp:read` key, copy the Claude Code / Claude Desktop config, revoke keys.
 * Key management needs `integrations.write` (enforced again in the actions).
 */

import type { Metadata } from "next";
import { WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { ClaudeConnectorPanel } from "@/components/integrations/claude-connector-panel";
import {
  getConnectorEndpointUrl,
  listConnectorConnections,
  listConnectorKeys,
} from "@/lib/mcp/connector-settings";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata: Metadata = { title: "Claude connector · Settings" };
export const dynamic = "force-dynamic";

export default async function ClaudeConnectorPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const canManage = hasPermission(ctx, "integrations.write");
  const [keys, connections, endpointUrl] = await Promise.all([
    canManage
      ? safeQuery("settings-claude-connector.keys", listConnectorKeys(orgId), [])
      : Promise.resolve([]),
    canManage
      ? safeQuery("settings-claude-connector.connections", listConnectorConnections(orgId), [])
      : Promise.resolve([]),
    getConnectorEndpointUrl(),
  ]);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/settings", label: "Settings" }} title="Claude" lead="Ask Claude about your villas, bookings and work in plain words. It reads, it does not change anything." />
      {canManage ? (
        <ClaudeConnectorPanel endpointUrl={endpointUrl} keys={keys} connections={connections} />
      ) : (
        <WorkEmpty title="An administrator connects Claude">Ask a director or an operations manager to do it.</WorkEmpty>
      )}
    </div>
  );
}
