import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { MaintenanceTicketForm } from "@/components/operations/maintenance-form";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";

export const metadata = { title: "New repair" };
export const dynamic = "force-dynamic";

export default async function NewMaintenanceTicketPage() {
  const [villas, projects] = await Promise.all([listVillas(), listProjects()]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations/maintenance", label: "Repairs" }} title="New repair" lead="Say what is broken and where. You can add photos after saving." />
      <DbStatusNotice />
      <MaintenanceTicketForm
        villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))}
        projects={projects.map((p) => ({ id: p.id, label: p.name }))}
        cancelHref="/dashboard/operations/maintenance"
      />
    </div>
  );
}
