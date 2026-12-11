import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { requireOrgId } from "@/features/auth/require-org";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getOrgCode, listIncomingHandovers, listOrgProjects } from "@/features/villa-handover/queries";
import { ownersSummary, villaLabel } from "@/features/villa-handover/handover-pure";
import { AcceptHandoverForm } from "@/components/villa-handover/handover-row-actions";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata: Metadata = { title: "Incoming villa handovers" };
export const dynamic = "force-dynamic";

const TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  pending: "warning",
  accepted: "success",
  declined: "danger",
  cancelled: "neutral",
};

export default async function IncomingHandoversPage() {
  const orgId = await requireOrgId();
  const ctx = await getCurrentUserContext();
  const isAdmin = Boolean(ctx.isOrgAdmin || ctx.isSuperAdmin);
  const [rows, projects, code] = await Promise.all([
    listIncomingHandovers(orgId),
    isAdmin ? listOrgProjects(orgId) : Promise.resolve([]),
    getOrgCode(orgId),
  ]);
  const pending = rows.filter((r) => r.status === "pending");
  const history = rows.filter((r) => r.status !== "pending");

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/villas">Villas</Link> / <span>Incoming handovers</span>
          </div>
          <h1>Incoming villa handovers</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Developers hand finished villas to you here, together with the owners and their shares.
            Give the developer your company code
            {code ? (
              <>
                {" "}
                <code className="mono text-[12px] text-ink">{code}</code>
              </>
            ) : null}
            . Accepting creates the villa, its owners and shares in your company.
          </p>
        </div>
      </div>

      <h2 className="display text-[22px] font-normal mt-[18px] mb-3.5">
        Waiting for you · <em>{pending.length}</em>
      </h2>
      {pending.length === 0 ? (
        <div className="card card-pad mb-[18px]">
          <EmptyState title="Nothing to accept" description="New handovers from developers appear here." />
        </div>
      ) : (
        <div className="flex flex-col gap-3 mb-[18px]">
          {pending.map((r) => (
            <div key={r.id} className="card card-pad">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-ink font-medium">{villaLabel(r.payload.villa)}</div>
                <div className="text-[12px] text-ink-3">
                  from {r.counterpartyName} ·{" "}
                  {new Date(r.createdAt).toLocaleDateString(undefined, { timeZone: APP_TIME_ZONE })}
                </div>
              </div>
              <div className="text-[13px] mt-1">
                {r.payload.villa.bedrooms} bedrooms
                {r.payload.villa.location ? ` · ${r.payload.villa.location}` : ""}
              </div>
              <div className="text-[13px] mt-1">Owners: {ownersSummary(r.payload.owners)}</div>
              {r.note && <div className="text-[12px] text-ink-3 mt-1">Note: {r.note}</div>}
              <div className="mt-3">
                {isAdmin ? (
                  <AcceptHandoverForm
                    id={r.id}
                    defaultProjectName={r.payload.villa.projectName}
                    projects={projects}
                  />
                ) : (
                  <p className="text-[12px] text-ink-3">A company administrator can accept this villa.</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <>
          <h2 className="display text-[22px] font-normal mt-[18px] mb-3.5">History</h2>
          <div className="card p-0 overflow-hidden mb-[18px]">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Villa</th>
                  <th scope="col">From</th>
                  <th scope="col">Owners</th>
                  <th scope="col">Status</th>
                  <th scope="col">Decided</th>
                </tr>
              </thead>
              <tbody>
                {history.map((r) => (
                  <tr key={r.id}>
                    <td className="text-ink font-medium">
                      {r.targetVillaId ? (
                        <Link href={`/dashboard/villas/${r.targetVillaId}`}>{villaLabel(r.payload.villa)}</Link>
                      ) : (
                        villaLabel(r.payload.villa)
                      )}
                    </td>
                    <td className="text-xs">{r.counterpartyName}</td>
                    <td className="text-xs">{ownersSummary(r.payload.owners)}</td>
                    <td>
                      <Badge tone={TONE[r.status] ?? "neutral"}>{r.status}</Badge>
                    </td>
                    <td className="text-xs text-ink-3">
                      {r.decidedAt
                        ? new Date(r.decidedAt).toLocaleDateString(undefined, { timeZone: APP_TIME_ZONE })
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
