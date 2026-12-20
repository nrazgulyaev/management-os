import "server-only";

import { headers } from "next/headers";
import { listApiKeysForOrg } from "@/lib/development/server/api/api-key-queries";
import { APP_TIME_ZONE } from "@/lib/timezone";
import type { ConnectorKeyRow } from "@/components/integrations/claude-connector-panel";

/** Public URL of the MCP endpoint, from the host the user is browsing on. */
export async function getConnectorEndpointUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "app.arconique.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}/api/mcp`;
}

const fmt = (d: Date | string | null) =>
  d
    ? new Date(d).toLocaleString("en-GB", {
        timeZone: APP_TIME_ZONE,
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

/** This org's keys that can reach the connector (scope mcp:read). */
export async function listConnectorKeys(organizationId: string): Promise<ConnectorKeyRow[]> {
  const keys = await listApiKeysForOrg(organizationId);
  return keys
    .filter((k) => (k.scopes ?? []).includes("mcp:read"))
    .map((k) => ({
      id: k.id,
      label: k.keyLabel,
      last4: k.keyLast4,
      isActive: k.isActive,
      createdAt: fmt(k.createdAt) ?? "",
      lastUsedAt: fmt(k.lastUsedAt),
    }));
}
