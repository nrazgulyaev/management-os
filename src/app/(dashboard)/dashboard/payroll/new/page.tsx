import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { createStaffAction } from "@/features/payroll/actions";
import { getOrgPayrollSettings } from "@/features/payroll/services";
import { listComplexes } from "@/features/service-charge/queries";
import { requireOrgId } from "@/features/auth/require-org";
import { StaffForm } from "../staff-form";

export const metadata = { title: "Add staff" };
export const dynamic = "force-dynamic";

export default async function NewStaffPage() {
  const [villas, projects, settings, complexes] = await Promise.all([
    listVillas(),
    listProjects(),
    getOrgPayrollSettings(),
    requireOrgId().then(listComplexes),
  ]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/payroll", label: "Payroll" }} title="Add a person" lead="Who they are, how they are paid and who pays for them." />
      <DbStatusNotice />
      <StaffForm
        mode="create"
        action={createStaffAction}
        cancelHref="/dashboard/payroll"
        orgStatutoryEnabled={settings?.statutoryEnabled ?? false}
        villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))}
        projects={projects.map((p) => ({ id: p.id, label: p.name }))}
        complexes={complexes}
      />
    </div>
  );
}
