import { notFound } from "next/navigation";
import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { updateStaffAction } from "@/features/payroll/actions";
import {
  getStaffById,
  listStaffAssignments,
  getOrgPayrollSettings,
} from "@/features/payroll/services";
import { listComplexes } from "@/features/service-charge/queries";
import { chargesByPerson } from "@/features/service-charge/people";
import { payerOf } from "@/features/payroll/payer-pure";
import { requireOrgId } from "@/features/auth/require-org";
import { requireDb } from "@/lib/db/client";
import { StaffForm } from "../../staff-form";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Edit staff" };
export const dynamic = "force-dynamic";

export default async function EditStaffPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const [member, villas, projects, assignments, settings, complexes, paying] = await Promise.all([
    getStaffById(id),
    listVillas(),
    listProjects(),
    listStaffAssignments(id),
    getOrgPayrollSettings(),
    listComplexes(organizationId),
    chargesByPerson(requireDb(), organizationId),
  ]);
  if (!member) notFound();
  const charges = paying.get(id) ?? [];

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payroll", label: "Payroll" }} title={member.fullName} lead="Changes count from the next payroll. Months that are already posted stay as they are." />
      <DbStatusNotice />
      <StaffForm
        mode="edit"
        action={updateStaffAction}
        cancelHref="/dashboard/payroll"
        orgStatutoryEnabled={settings?.statutoryEnabled ?? false}
        villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))}
        projects={projects.map((p) => ({ id: p.id, label: p.name }))}
        complexes={complexes}
        defaults={{
          id: member.id,
          fullName: member.fullName,
          roleLabel: member.roleLabel,
          compMode: member.compMode as "salaried" | "per_villa_fixed" | "per_service",
          payer: payerOf(member.costBearer, charges),
          charges: charges.map(({ projectId, percent }) => ({ projectId, percent })),
          monthlyRateMinor: member.monthlyRateMinor,
          perVillaRateMinor: member.perVillaRateMinor,
          currency: member.currency,
          allocationScope: member.allocationScope as "villa" | "project_pool" | "company",
          villaId: member.villaId,
          projectId: member.projectId,
          active: member.active,
          notes: member.notes,
          hiredOn: member.hiredOn,
          endedOn: member.endedOn,
          rateEffectiveFrom: member.rateEffectiveFrom,
          statutoryEnabled: member.statutoryEnabled,
          ptkpStatus: member.ptkpStatus as
            | "TK/0"
            | "TK/1"
            | "TK/2"
            | "TK/3"
            | "K/0"
            | "K/1"
            | "K/2"
            | "K/3"
            | null,
          noNpwp: member.noNpwp,
          // Programmes mean something only once BPJS is on; before that all three are offered.
          bpjsHealth: !member.statutoryEnabled || member.bpjsHealth,
          bpjsWork: !member.statutoryEnabled || member.bpjsWork,
          bpjsPension: !member.statutoryEnabled || member.bpjsPension,
          thrHoliday: member.thrHoliday,
          assignments: assignments
            .filter((a) => a.active)
            .map((a) => ({ villaId: a.villaId, projectId: a.projectId, weight: a.weight })),
        }}
      />
    </div>
  );
}
