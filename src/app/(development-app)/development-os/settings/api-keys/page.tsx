import { humanize, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requireOrgId } from "@/features/auth/require-org";
import { listApiKeysForOrg } from "@/lib/development/server/api/api-key-queries";
import { safeQuery } from "@/lib/development/safe-query";
import { ApiKeyModalForm } from "@/components/development/platform/api-key-modal-form";
import { ApiKeyRevokeButton } from "@/components/development/platform/api-key-row-actions";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { ClaudeConnectorPanel } from "@/components/integrations/claude-connector-panel";
import {
  getConnectorEndpointUrl,
  listConnectorConnections,
  listConnectorKeys,
} from "@/lib/mcp/connector-settings";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";

export const metadata: Metadata = { title: "API keys · Settings" };
export const dynamic = "force-dynamic";

export default async function ApiKeysPage() {
  const me = await getCurrentAppUser();
  const orgId = await requireOrgId();
  const keys = await safeQuery(
    "settings-api-keys.listApiKeysForOrg",
    listApiKeysForOrg(orgId),
    [] as Awaited<ReturnType<typeof listApiKeysForOrg>>,
  );

  const canManage = hasPermission(await getCurrentUserContext(), "integrations.write");
  const [connectorKeys, connections, endpointUrl] = await Promise.all([
    canManage
      ? safeQuery("settings-api-keys.listConnectorKeys", listConnectorKeys(orgId), [])
      : Promise.resolve([]),
    canManage
      ? safeQuery("settings-api-keys.listConnectorConnections", listConnectorConnections(orgId), [])
      : Promise.resolve([]),
    getConnectorEndpointUrl(),
  ]);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <span>Settings</span> / <span>API keys</span>
          </div>
          <h1>API keys</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Keys that let other systems read or write your data. A key is shown once, when you create it.
          </p>
        </div>
        {me ? (
          <div className="actions">
            <ApiKeyModalForm />
          </div>
        ) : null}
      </div>

      {!me ? (
        <div>
          <h2 className="section-title">API keys</h2>
          <Card padding="default">
            <EmptyState title="Sign in" description="Log in to manage API keys." />
          </Card>
        </div>
      ) : (
        <div>
          <h2 className="section-title">{keys.length} keys on file</h2>
          {keys.length === 0 ? (
            <Card padding="default">
              <EmptyState
                title="No API keys yet"
                description="Use “Generate API key” above to create your first key. It is shown once, so save it right away."
              />
            </Card>
          ) : (
            <Card padding="none" overflowHidden>
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Label</th>
                    <th scope="col">Prefix</th>
                    <th scope="col">Last 4</th>
                    <th scope="col">Type</th>
                    <th scope="col">Scopes</th>
                    <th scope="col" className="num">Rate / min</th>
                    <th scope="col">Last used</th>
                    <th scope="col">Status</th>
                    <th scope="col" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id}>
                      <td className="row-title">{k.keyLabel}</td>
                      <td className="mono text-xs">{k.keyPrefix}…</td>
                      <td className="mono text-xs">…{k.keyLast4}</td>
                      <td className="text-xs">{humanize(k.keyType)}</td>
                      <td className="text-xs text-ink-3">
                        {(k.scopes ?? []).join(", ") || "—"}
                      </td>
                      <td className="num mono text-xs">
                        {k.rateLimitPerMinute}
                      </td>
                      <td className="text-xs text-ink-3">
                        {k.lastUsedAt
                          ? showMoment(k.lastUsedAt)
                          : "never"}
                      </td>
                      <td>
                        <HandoffBadge tone={k.isActive ? "ok" : "soft"}>
                          {k.isActive ? "active" : "revoked"}
                        </HandoffBadge>
                      </td>
                      <td className="text-right">
                        {k.isActive ? (
                          <ApiKeyRevokeButton keyId={k.id} />
                        ) : (
                          <span className="text-xs text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}

      {me && canManage ? (
        <div className="mt-8">
          <h2 className="section-title">Claude connector</h2>
          <Card padding="default">
            <ClaudeConnectorPanel endpointUrl={endpointUrl} keys={connectorKeys} connections={connections} />
          </Card>
        </div>
      ) : null}
    </DevelopmentShell>
  );
}
