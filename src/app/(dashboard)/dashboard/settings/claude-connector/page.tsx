/**
 * Claude connector — Management OS settings.
 *
 * Setup for the read-only Arconique OS MCP connector (/api/mcp): create an
 * `mcp:read` key, copy the Claude Code / Claude Desktop config, revoke keys.
 * Key management needs `integrations.write` (enforced again in the actions).
 */

import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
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
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/settings">Settings</Link> / <span>Claude connector</span>
          </div>
          <h1>Claude connector</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Ask Claude about your villas, bookings and operations in plain language. Read-only.
          </p>
        </div>
      </div>
      <Card padding="default">
        {canManage ? (
          <ClaudeConnectorPanel endpointUrl={endpointUrl} keys={keys} connections={connections} />
        ) : (
          <EmptyState
            title="Admins only"
            description="Ask a director or operations manager to create a Claude connector key."
          />
        )}
      </Card>
    </div>
  );
}
