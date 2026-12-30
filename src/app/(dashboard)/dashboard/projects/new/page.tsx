import { WorkHead } from "@/components/dashboard/work-page";
import { DbStatusNotice } from "@/components/admin/db-status";
import { ProjectForm } from "./form";

export const metadata = { title: "New project" };

export default function NewProjectPage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/projects", label: "Projects" }} title="New project" lead="A project is a complex of villas. The villas are added after it." />
      <DbStatusNotice />
      <div className="sheet-form">
        <ProjectForm mode="create" />
      </div>
    </div>
  );
}
