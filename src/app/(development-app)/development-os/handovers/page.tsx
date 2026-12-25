import { humanize, showDate } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { listHandoverableVillas, listOutgoingHandovers } from "@/features/villa-handover/queries";
import { ownersSummary, villaLabel } from "@/features/villa-handover/handover-pure";
import { NewHandoverForm } from "@/components/villa-handover/new-handover-form";
import { CancelHandoverButton } from "@/components/villa-handover/handover-row-actions";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata: Metadata = { title: "Villa handovers · Development OS" };
export const dynamic = "force-dynamic";

const TONE: Record<string, "ok" | "warn" | "danger" | "soft"> = {
  pending: "warn",
  accepted: "ok",
  declined: "danger",
  cancelled: "soft",
};

export default async function DevHandoversPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const isAdmin = Boolean(ctx.isOrgAdmin || ctx.isSuperAdmin);
  const [rows, villas] = await Promise.all([
    listOutgoingHandovers(orgId),
    isAdmin ? listHandoverableVillas(orgId) : Promise.resolve([]),
  ]);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <span>Villa handovers</span>
          </div>
          <h1>Villa handovers</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Hand a finished villa to the management company that will run it. They receive the
            villa with its owners and shares and accept it on their side. Construction history,
            sales and investors stay here.
          </p>
        </div>
      </div>

      {isAdmin && (
        <div className="mb-[18px]">
          <h2 className="section-title">New handover</h2>
          <Card padding="default">
            <NewHandoverForm villas={villas} />
          </Card>
        </div>
      )}

      <h2 className="section-title">Sent handovers</h2>
      {rows.length === 0 ? (
        <Card padding="default">
          <EmptyState title="No handovers yet" description="Handovers you send will appear here." />
        </Card>
      ) : (
        <Card padding="none" overflowHidden>
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Villa</th>
                <th scope="col">To</th>
                <th scope="col">Owners</th>
                <th scope="col">Status</th>
                <th scope="col">Sent</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="row-title">{villaLabel(r.payload.villa)}</td>
                  <td className="text-[12px]">{r.counterpartyName}</td>
                  <td className="text-[12px]">{ownersSummary(r.payload.owners)}</td>
                  <td>
                    <HandoffBadge tone={TONE[r.status] ?? "soft"}>{humanize(r.status)}</HandoffBadge>
                    {r.decisionNote && <div className="text-[11px] text-ink-3 mt-1">{r.decisionNote}</div>}
                  </td>
                  <td className="text-[12px] text-ink-3">
                    {showDate(r.createdAt)}
                  </td>
                  <td className="text-right">
                    {isAdmin && r.status === "pending" && <CancelHandoverButton id={r.id} />}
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
