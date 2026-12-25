import { humanize, showDate, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { Card, HandoffBadge, Kpi } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { bankConnections } from "@/lib/db/schema/banking";
import { BankConnectionActions } from "@/components/banking/connection-actions-buttons";

import { requireOrgId } from "@/features/auth/require-org";
import { notFoundUnlessUuid } from "@/lib/route-params";
export const metadata: Metadata = {
  title: "Bank connection · Development OS",
};
export const dynamic = "force-dynamic";

const STATUS_TONE: Record<string, "ok" | "danger" | "warn" | "soft"> = {
  active: "ok",
  error: "danger",
  pending: "warn",
  paused: "warn",
  dry_run: "warn",
  archived: "soft",
  connecting: "warn",
};

export default async function BankConnectionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Bank connection</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const [conn] = await db
    .select()
    .from(bankConnections)
    .where(and(eq(bankConnections.id, id), eq(bankConnections.organizationId, await requireOrgId())))
    .limit(1);
  if (!conn) notFound();

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/banking">Banking</Link> /{" "}
            <span>{conn.accountName ?? conn.externalAccountId}</span>
          </div>
          <h1>{conn.accountName ?? conn.externalAccountId}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Per-connection diagnostics + manual triggers.
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/banking" className="btn btn-secondary btn-sm">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            All connections
          </Link>
        </div>
      </div>

      <div>
        <h2 className="section-title">Status</h2>
        <Card padding="default">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <Kpi
              label="Status"
              value={
                <HandoffBadge tone={STATUS_TONE[conn.status] ?? "soft"}>
                  {humanize(conn.status)}
                </HandoffBadge>
              }
            />
            <Kpi
              label="External ID"
              value={
                <span className="font-mono text-xs">{conn.externalAccountId}</span>
              }
            />
            <Kpi label="Currency" value={<span className="font-mono">{conn.currency}</span>} />
            <Kpi
              label="Last sync"
              value={
                <span className="text-sm">
                  {conn.lastSyncedAt
                    ? showMoment(conn.lastSyncedAt)
                    : "—"}
                </span>
              }
            />
          </div>
          <BankConnectionActions
            connectionId={conn.id}
            status={conn.status}
            provider={conn.provider}
          />
          {conn.lastSyncError && (
            <div className="mt-4 rounded border border-danger/30 bg-danger-weak px-3 py-2 text-xs text-danger">
              <strong>Last error:</strong> {conn.lastSyncError}
            </div>
          )}
        </Card>
      </div>

      <div>
        <h2 className="section-title">Sync configuration</h2>
        <Card padding="default">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Kpi
              label="Auto-sync"
              value={
                <HandoffBadge tone={conn.autoSyncEnabled ? "ok" : "soft"}>
                  {conn.autoSyncEnabled ? "Enabled" : "Disabled"}
                </HandoffBadge>
              }
            />
            <Kpi
              label="Cadence"
              value={`${conn.syncFrequencyMinutes} minutes`}
            />
            <Kpi
              label="Connected"
              value={
                <span className="text-sm">
                  {conn.connectedAt
                    ? showDate(conn.connectedAt)
                    : "—"}
                </span>
              }
            />
          </div>
        </Card>
      </div>

      {(conn.provider === "mandiri" ||
        conn.provider === "bca" ||
        conn.provider === "manual") && (
        <div>
          <h2 className="section-title">Statement upload</h2>
          <Card padding="default">
            <p className="text-sm text-ink-tertiary">
              This provider ingests transactions via CSV statement upload. Use{" "}
              <Link
                href="/development-os/finance/statement-import"
                className="underline"
              >
                /finance/statement-imports
              </Link>{" "}
              to upload statements; the parser links them back to this account.
            </p>
          </Card>
        </div>
      )}
    </DevelopmentShell>
  );
}
