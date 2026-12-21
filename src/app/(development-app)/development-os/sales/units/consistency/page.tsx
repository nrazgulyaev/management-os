import type { Metadata } from "next";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { SyncStoredStatusButton } from "@/components/development/sales/unit-consistency-client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { getConsistencyReport } from "@/lib/development/server/sales/unit-consistency";
import { CANONICAL_STATE_LABEL } from "@/lib/development/sales/unit-availability-pure";

/**
 * Unit consistency report: units whose stored board/record fields disagree
 * with the canonical availability derived from reservations, contracts,
 * handovers and the board's own controls.
 */
export const metadata: Metadata = { title: "Unit consistency · Development OS" };
export const dynamic = "force-dynamic";

export default async function UnitConsistencyPage() {
  await requireInternalUser();
  const orgId = await requireOrgId();
  const report = await safeQuery("unit-consistency", getConsistencyReport(orgId), { checked: 0, rows: [] });
  const fixable = report.rows.filter((r) => r.fixable).map((r) => r.villaId);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/sales">Sales</Link> /{" "}
            <Link href="/development-os/sales/units">Unit board</Link> / <span>Consistency</span>
          </div>
          <h1>Unit consistency</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            A unit&apos;s sale status is worked out from its reservation, contract and handover records.
            This lists units where something stored disagrees with that. &quot;Sync stored status&quot; only
            clears stale holds and the not-released flag on the board — it never changes reservations,
            contracts, prices or buyer records. The rest need a manual fix where they are listed.
          </p>
        </div>
        <div className="right">
          <SyncStoredStatusButton villaIds={fixable} label={`Sync stored status (${fixable.length})`} />
        </div>
      </div>

      {report.rows.length === 0 ? (
        <Card padding="default">
          <EmptyState
            title="No mismatches"
            description={`${report.checked} unit${report.checked === 1 ? "" : "s"} checked — every stored status agrees with the records.`}
          />
        </Card>
      ) : (
        <Card padding="none">
          <table className="data">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Actual state</th>
                <th>Mismatch</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.villaId}>
                  <td>
                    <div className="row-title">{r.label}</div>
                    <div className="text-[12px] text-ink-3">{r.projectName}</div>
                  </td>
                  <td>
                    <HandoffBadge tone="info">{CANONICAL_STATE_LABEL[r.state]}</HandoffBadge>
                    <div className="text-[12px] text-ink-3 mt-1">{r.reason}</div>
                  </td>
                  <td>
                    <ul className="text-[13px] space-y-1">
                      {r.mismatches.map((m) => (
                        <li key={m.kind}>
                          {m.message}
                          {m.fixable ? "" : " (manual fix)"}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td className="text-right">
                    {r.fixable ? <SyncStoredStatusButton villaIds={[r.villaId]} label="Sync" /> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </DevelopmentShell>
  );
}
