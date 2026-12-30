import { notFound } from "next/navigation";
import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { ProjectForm } from "@/features/projects/form";
import { getProjectBySlug } from "@/features/projects/services";

export const metadata = { title: "Edit project" };
export const dynamic = "force-dynamic";

export default async function EditProjectPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const project = await getProjectBySlug(slug);
  if (!project || project.source === "mock" && !project.id) notFound();
  if (!project) notFound();

  return (
    <div className="work">
      <WorkHead crumb={{ href: `/dashboard/projects/${project.slug}`, label: project.name }} title="Change the project" lead="The history of the project keeps who changed what." />
      <DbStatusNotice />
      <div className="sheet-form">
        <ProjectForm
          mode="edit"
          defaults={{
            id: project.id,
            slug: project.slug,
            name: project.name,
            concept: project.concept,
            location: project.location,
            area: project.area,
            description: project.description,
            status: project.status,
            managementStatus: project.managementStatus,
            totalVillas: project.totalVillas,
            targetHandoverDate: project.targetHandoverDate,
            leaseholdUntil: project.leaseholdUntil,
          }}
          cancelHref={`/dashboard/projects/${project.slug}`}
        />
      </div>
    </div>
  );
}
