import Link from "next/link";
import { WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { listProjects } from "@/features/projects/services";
import { VillaForm } from "./form";

export const metadata = { title: "New villa" };
export const dynamic = "force-dynamic";

export default async function NewVillaPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const { project } = await searchParams;
  const projects = await listProjects();

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/villas", label: "Villas" }} title="New villa" lead="The number has to be different from the other villas of the same project." />
      <DbStatusNotice />
      {projects.length === 0 ? (
        <WorkEmpty
          photo="project-aerial"
          title="Add a project first"
          actions={
            <Link href="/dashboard/projects/new" className="btn btn-primary">
              New project
            </Link>
          }
        >
          A project is a complex, and every villa belongs to one. Make the project, then come back here.
        </WorkEmpty>
      ) : (
        <div className="sheet-form">
          <VillaForm
            mode="create"
            projects={projects.map((p) => ({ id: p.id, name: p.name }))}
            defaultProjectId={project}
          />
        </div>
      )}
    </div>
  );
}
