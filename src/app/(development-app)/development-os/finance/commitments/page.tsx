import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { and, eq, inArray } from "drizzle-orm";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, THead, TBody, TR, TH, TD, TDNum } from "@/components/ui/table";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import {
  devCostCategories,
  devTransactions,
} from "@/lib/db/schema/dev-finance";
import { projects } from "@/lib/db/schema/projects";
import { contacts } from "@/lib/db/schema/contacts";
import { getCommitmentsLedger } from "@/lib/development/server/commitments-ledger";
import {
  COMMITMENT_LEDGER_STATUS_LABEL,
  commitmentLedgerStatusTone,
} from "@/lib/development/constants/commitment-ledger-constants";
import { formatUsdMinor } from "@/lib/development/constants/investor-constants";
import { safeQuery } from "@/lib/development/safe-query";

import { requireOrgId } from "@/features/auth/require-org";
export const metadata: Metadata = {
  title: "Commitments (PO) · Development OS",
};
export const dynamic = "force-dynamic";

/** Map the legacy Badge tone vocabulary onto the handoff badge palette. */
const HANDOFF_TONE: Record<
  string,
  "ok" | "warn" | "danger" | "gold" | "info" | "soft"
> = {
  success: "ok",
  warning: "warn",
  danger: "danger",
  gold: "gold",
  info: "info",
  neutral: "soft",
};

export default async function CommitmentsLedgerPage() {
  const db = getDb();

  const rows = db
    ? await safeQuery(
        "getCommitmentsLedger",
        getCommitmentsLedger({}),
        [] as Awaited<ReturnType<typeof getCommitmentsLedger>>,
        4000,
      )
    : [];

  // Enrich with project / category / vendor names + paid totals in a few
  // set-based queries (no N+1).
  const projectIds = [...new Set(rows.map((r) => r.projectId))];
  const categoryIds = [...new Set(rows.map((r) => r.categoryId))];
  const vendorIds = [
    ...new Set(rows.map((r) => r.vendorContactId).filter(Boolean) as string[]),
  ];
  const commitmentIds = rows.map((r) => r.id);

  const [projectRows, categoryRows, vendorRows, paidRows] = db
    ? await Promise.all([
        projectIds.length
          ? db
              .select({ id: projects.id, name: projects.name })
              .from(projects)
              .where(and(inArray(projects.id, projectIds), eq(projects.organizationId, await requireOrgId())))
          : Promise.resolve([] as { id: string; name: string }[]),
        categoryIds.length
          ? db
              .select({
                id: devCostCategories.id,
                name: devCostCategories.displayName,
              })
              .from(devCostCategories)
              .where(and(inArray(devCostCategories.id, categoryIds), eq(devCostCategories.organizationId, await requireOrgId())))
          : Promise.resolve([] as { id: string; name: string }[]),
        vendorIds.length
          ? db
              .select({ id: contacts.id, name: contacts.fullName })
              .from(contacts)
              .where(and(inArray(contacts.id, vendorIds), eq(contacts.organizationId, await requireOrgId())))
          : Promise.resolve([] as { id: string; name: string }[]),
        commitmentIds.length
          ? db
              .select({
                commitmentId: devTransactions.relatedCommitmentId,
                paidUsdMinor: devTransactions.amountUsdMinor,
              })
              .from(devTransactions)
              .where(and(
                inArray(devTransactions.relatedCommitmentId, commitmentIds)
              , eq(devTransactions.organizationId, await requireOrgId())))
          : Promise.resolve(
              [] as { commitmentId: string | null; paidUsdMinor: bigint }[],
            ),
      ])
    : [[], [], [], []];

  const projectName = new Map(projectRows.map((p) => [p.id, p.name]));
  const categoryName = new Map(categoryRows.map((c) => [c.id, c.name]));
  const vendorName = new Map(vendorRows.map((v) => [v.id, v.name]));
  const paidByCommitment = new Map<string, bigint>();
  for (const p of paidRows) {
    if (!p.commitmentId) continue;
    paidByCommitment.set(
      p.commitmentId,
      (paidByCommitment.get(p.commitmentId) ?? 0n) + BigInt(p.paidUsdMinor),
    );
  }

  const totalCommittedUsd = rows.reduce(
    (acc, r) => acc + BigInt(r.amountUsdMinor),
    0n,
  );
  const totalPaidUsd = [...paidByCommitment.values()].reduce(
    (acc, v) => acc + v,
    0n,
  );

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <span>Commitments (PO)</span>
          </div>
          <h1>Procurement commitments</h1>
          <div className="label mt-2">
            {db
              ? `${rows.length} commitments · ${formatUsdMinor(totalCommittedUsd)} committed · ${formatUsdMinor(totalPaidUsd)} paid`
              : "Database not configured"}
          </div>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Signed vendor POs / contracts (the &apos;Committed&apos; state of the
            three-state cost ledger). Approve, record manual payments, and track
            paid-vs-committed as actuals land against each PO.
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/finance/commitments/new" className="btn btn-accent btn-sm">
            <Plus className="w-4 h-4" strokeWidth={1.75} />
            New commitment
          </Link>
          <Link href="/development-os" className="btn btn-secondary btn-sm">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Command center
          </Link>
        </div>
      </div>

      {!db && (
        <EmptyState
          title="Commitments need the database"
          description="Database connection not configured. Contact support."
          action={<HandoffBadge tone="warn">The database is not connected yet.</HandoffBadge>}
        />
      )}

      {db && (
        <div>
          <h2 className="section-title">All commitments</h2>
          {rows.length === 0 ? (
            <EmptyState
              title="No commitments yet"
              description="Create your first vendor PO to start tracking committed cost and manual payments."
              action={
                <Link href="/development-os/finance/commitments/new" className="btn btn-accent btn-sm">
                  <Plus className="w-4 h-4" strokeWidth={1.75} />
                  New commitment
                </Link>
              }
            />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Code</TH>
                  <TH>Description</TH>
                  <TH>Project</TH>
                  <TH>Category</TH>
                  <TH>Vendor</TH>
                  <TH>Committed</TH>
                  <TH>Paid</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => {
                  const paid = paidByCommitment.get(r.id) ?? 0n;
                  return (
                    <TR key={r.id}>
                      <TD className="font-mono text-xs">
                        <Link
                          href={`/development-os/finance/commitments/${r.id}`}
                          className="hover:underline"
                        >
                          {r.commitmentCode}
                        </Link>
                      </TD>
                      <TD className="text-xs">{r.description}</TD>
                      <TD className="text-xs">
                        {projectName.get(r.projectId) ?? "—"}
                      </TD>
                      <TD className="text-xs">
                        {categoryName.get(r.categoryId) ?? "—"}
                      </TD>
                      <TD className="text-xs">
                        {r.vendorContactId
                          ? (vendorName.get(r.vendorContactId) ?? "—")
                          : (
                            <span className="text-ink-tertiary">No vendor</span>
                          )}
                      </TD>
                      <TDNum>
                        {formatUsdMinor(BigInt(r.amountUsdMinor))}
                      </TDNum>
                      <TDNum>{formatUsdMinor(paid)}</TDNum>
                      <TD>
                        <HandoffBadge tone={HANDOFF_TONE[commitmentLedgerStatusTone(r.status)]}>
                          {COMMITMENT_LEDGER_STATUS_LABEL[
                            r.status as keyof typeof COMMITMENT_LEDGER_STATUS_LABEL
                          ] ?? r.status}
                        </HandoffBadge>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </div>
      )}
    </DevelopmentShell>
  );
}
