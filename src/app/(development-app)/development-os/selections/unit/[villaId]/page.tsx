import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireOrgId } from "@/features/auth/require-org";
import { getUnitSummary } from "@/lib/development/server/selections/selections";
import { formatDelta } from "@/lib/development/selections/selections-pure";
import { formatDate } from "@/lib/utils";

/**
 * Site-team summary for ONE unit: what to build per selection category. Only
 * approved choices are instructions; anything else is shown as not final.
 */
export const metadata: Metadata = { title: "Unit selections · Development OS" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function UnitSelectionSummaryPage({ params }: { params: Promise<{ villaId: string }> }) {
  const { villaId } = await params;
  if (!UUID.test(villaId)) notFound();
  const orgId = await requireOrgId();
  const s = await getUnitSummary(orgId, villaId);
  if (!s) notFound();

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os/selections">Buyer selections</Link> / <span>{s.unitCode}</span>
          </div>
          <h1>
            {s.unitCode} — selections
          </h1>
          <p className="text-[13px] text-ink-3 mt-2">
            {s.projectName}
            {s.buyerName ? ` · Buyer ${s.buyerName}` : ""}. Build only the <strong>approved</strong> choices. Locked = the buyer deadline has passed.
          </p>
        </div>
      </div>
      <div className="card p-0 overflow-x-auto">
        <table className="data w-full text-[13px]">
          <thead>
            <tr>
              <th>Category</th>
              <th>What to build</th>
              <th>Lead time</th>
              <th>Status</th>
              <th>Deadline</th>
              <th className="text-right">Upgrade</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-4 text-ink-3">
                  No selection categories are set up for this project.
                </td>
              </tr>
            )}
            {s.rows.map((r) => (
              <tr key={r.categoryId}>
                <td className="row-title">{r.categoryName}</td>
                <td>
                  {r.optionName ?? <span className="text-ink-3">No choice yet</span>}
                  {r.optionDescription && <div className="text-[11px] text-ink-3">{r.optionDescription}</div>}
                </td>
                <td>{r.leadTimeDays != null ? `${r.leadTimeDays} days` : "—"}</td>
                <td>
                  {r.status === "approved" ? (
                    <HandoffBadge tone="ok">Approved</HandoffBadge>
                  ) : r.status === "submitted" ? (
                    <HandoffBadge tone="warn">Awaiting approval</HandoffBadge>
                  ) : r.status === "rejected" ? (
                    <HandoffBadge tone="danger">Rejected</HandoffBadge>
                  ) : r.status === "draft" ? (
                    <HandoffBadge tone="soft">Buyer drafting</HandoffBadge>
                  ) : (
                    <HandoffBadge tone="soft">Not chosen</HandoffBadge>
                  )}
                </td>
                <td>
                  {r.deadline ? formatDate(r.deadline, "short") : "—"} {r.locked && <HandoffBadge tone="info">Locked</HandoffBadge>}
                </td>
                <td className="num text-right">{r.optionName ? formatDelta(r.priceDeltaUsdMinor) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.contractGroupId && (
        <p className="text-[12px] text-ink-3 mt-3">
          Price differences are handled as contract variations on the{" "}
          <Link className="underline" href={`/development-os/contracts/${s.contractGroupId}`}>
            unit&apos;s contract
          </Link>
          , not here.
        </p>
      )}
    </DevelopmentShell>
  );
}
