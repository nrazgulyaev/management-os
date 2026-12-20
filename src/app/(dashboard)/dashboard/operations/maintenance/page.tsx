import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { MaintenanceTicketCard } from "@/components/operations/maintenance-ticket-card";
import { MaintenanceAddButton } from "@/components/operations/maintenance-add-button";
import { listMaintenanceTickets } from "@/features/operations/services";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { requireOrgId } from "@/features/auth/require-org";
import { OperationsRowActions } from "@/components/dashboard/operations/operations-row-actions";
import { compareByUrgency } from "@/features/maintenance/triage-pure";
import { NoItemsYet } from "@/components/ui/primitives";

export const metadata = { title: "Operations · Maintenance" };
export const dynamic = "force-dynamic";

export default async function MaintenancePage() {
  const organizationId = await requireOrgId();
  const [tickets, villas, projects] = await Promise.all([
    listMaintenanceTickets({ limit: 200, organizationId }),
    listVillas(),
    listProjects(),
  ]);
  // Most urgent open tickets first (triage level, then least SLA time left).
  const nowMs = Date.now();
  tickets.sort((a, b) => compareByUrgency(a, b, nowMs));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName}` }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  return (
    <div className="flex flex-col gap-8">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/operations">Operations</Link> /{" "}
            <span>Maintenance</span>
          </div>
          <h1>Maintenance tickets</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Reported issues, repair triage, and parts coordination. Sorted by urgency, then time left on the SLA.
          </p>
        </div>
        <div className="actions">
          <MaintenanceAddButton villas={villaOpts} projects={projectOpts} />
        </div>
      </div>
      <DbStatusNotice />
      <div className="flex flex-col gap-2">
        {tickets.length === 0 ? (
          <NoItemsYet
            entityLabel="maintenance tickets"
            description="Log your first maintenance ticket to start tracking repairs."
            addHref="/dashboard/operations/maintenance/new"
            addLabel="New ticket"
          />
        ) : (
          tickets.map((t) => (
            <div key={t.id} className="relative">
              <MaintenanceTicketCard
                ticket={t}
                href={`/dashboard/operations/maintenance/${t.id}`}
              />
              <div className="absolute top-3 right-3 z-10">
                <OperationsRowActions
                  kind="maintenance"
                  row={{
                    id: t.id,
                    displayName: t.title,
                    detailHref: `/dashboard/operations/maintenance/${t.id}`,
                    values: {
                      title: t.title,
                      description: t.description ?? "",
                      issueCategory: t.issueCategory,
                      severity: t.severity,
                      villaId: t.villaId ?? "",
                      projectId: t.projectId ?? "",
                      ownerChargeable: t.ownerChargeable,
                      estimatedCostMinor:
                        t.estimatedCostMinor != null
                          ? String(t.estimatedCostMinor)
                          : "",
                      currency: t.currency ?? "",
                    },
                  }}
                />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
