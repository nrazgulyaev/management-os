import "server-only";

import { WorkHead } from "@/components/dashboard/work-page";
import { ServiceEditorForm } from "@/components/guest-services/service-editor";
import { listAllCatalogServices, listCategories } from "@/features/guest-services/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "New service" };
export const dynamic = "force-dynamic";

export default async function NewServicePage() {
  const [categories, projects, villas, services] = await Promise.all([listCategories(), listProjects(), listVillas(), listAllCatalogServices({ limit: 500 })]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/guest-services/catalog", label: "Service menu" }} title="New service" lead="Guests see it on their stay page as soon as you save it." />
      <ServiceEditorForm
        categories={categories.map((c) => ({ id: c.id, name: c.name }))}
        projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        villas={villas.map((v) => ({ id: v.id, unitCode: v.unitCode, projectName: v.projectName }))}
        known={services.map((s) => ({ name: s.name, serviceKey: s.serviceKey }))}
      />
    </div>
  );
}
