import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { PreventiveScheduleForm } from "@/components/operations/preventive-form";
import { listVillas } from "@/features/villas/services";
import { listProjects } from "@/features/projects/services";
import { listAppUsers } from "@/features/auth/users-service";
import { listChecklistTemplates } from "@/features/operations/services";

export const metadata = { title: "New plan" };
export const dynamic = "force-dynamic";

export default async function NewPreventivePage() {
  const [villas, projects, users, templates] = await Promise.all([
    listVillas(),
    listProjects(),
    listAppUsers(),
    listChecklistTemplates(),
  ]);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations/preventive", label: "Planned care" }} title="New plan" lead="Work that repeats. A task appears by itself on the day it is due." />
      <DbStatusNotice />
      <PreventiveScheduleForm
        villas={villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }))}
        projects={projects.map((p) => ({ id: p.id, label: p.name }))}
        templates={templates.map((t) => ({ id: t.id, label: t.name }))}
        appUsers={users.map((u) => ({ id: u.id, label: u.fullName }))}
        cancelHref="/dashboard/operations/preventive"
      />
    </div>
  );
}
