import { notFound } from "next/navigation";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { CategoryEditorForm } from "@/components/guest-services/category-editor";
import { ServiceMenu } from "@/components/guest-services/service-menu";
import { isSuperAdminContext } from "@/features/auth/require-super-admin";
import { getCategoryById, listAllCatalogServices } from "@/features/guest-services/services";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Group of the menu" };
export const dynamic = "force-dynamic";

export default async function EditCategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  // Shared by every company (no organization_id): PLATFORM super-admin (allowlist) only.
  const [category, { ok: canManage }, menu] = await Promise.all([getCategoryById(id), isSuperAdminContext(), listAllCatalogServices({ limit: 500 })]);
  if (!category) notFound();
  const services = menu.filter((m) => m.categoryId === id && m.status !== "archived");
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/guest-services/categories", label: "Groups of the menu" }} title={category.name} lead={canManage ? "A change here is seen by every company." : category.description ?? "Arconique keeps the groups the same for everyone."} />
      {canManage && <CategoryEditorForm category={category} />}
      <WorkCard title="Services in this group" count={services.length}>
        {services.length === 0 ? <p className="case-none">No services here yet. Choose this group when you add one to the menu.</p> : <ServiceMenu services={services} />}
      </WorkCard>
    </div>
  );
}
