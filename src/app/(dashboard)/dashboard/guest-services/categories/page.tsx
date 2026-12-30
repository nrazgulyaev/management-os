import Link from "next/link";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CategoryAddButton } from "@/components/guest-services/category-add-button";
import { isSuperAdminContext } from "@/features/auth/require-super-admin";
import { listAllCatalogServices, listCategories } from "@/features/guest-services/services";

export const metadata = { title: "Groups of the menu" };
export const dynamic = "force-dynamic";

export default async function CategoriesPage() {
  // The groups are shared by every company (no organization_id), so only a
  // PLATFORM super-admin (allowlist) may change them: isSuperAdminContext, not
  // the raw super_admin role that the admin of one company also holds.
  const [categories, { ok: canManage }, services] = await Promise.all([
    listCategories({ includeArchived: true }),
    isSuperAdminContext(),
    listAllCatalogServices({ status: "active", limit: 500 }),
  ]);
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/guest-services/catalog", label: "Service menu" }}
        title="Groups of the menu"
        lead={canManage ? "The parts of the menu, in the order guests see them. All companies share the same groups." : "The parts of the menu, in the order guests see them. Arconique keeps them the same for everyone."}
        actions={canManage && categories.length > 0 && <CategoryAddButton />}
      />
      {categories.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="There are no groups yet" actions={canManage && <CategoryAddButton />}>
          Services stand in one list until the first group appears.
        </WorkEmpty>
      ) : (
        <WorkCard title="Groups" count={categories.length}>
          <ul className="stays lists">
            {categories.map((c) => {
              const names = services.filter((s) => s.categoryId === c.id).map((s) => s.name);
              return (
                <li key={c.id} data-past={c.status !== "active" || undefined}>
                  <div className="who">
                    {canManage ? <Link href={`/dashboard/guest-services/categories/${c.id}`}>{c.name}</Link> : <b>{c.name}</b>}
                    {c.description && <small>{c.description}</small>}
                  </div>
                  <div className="when">
                    <b>{names.length === 0 ? "Empty" : `${names.length} ${names.length === 1 ? "service" : "services"}`}</b>
                    {names.length > 0 && <small>{names.slice(0, 3).join(", ") + (names.length > 3 ? " and more" : "")}</small>}
                  </div>
                  <StateDot tone={c.status === "active" ? "ok" : "quiet"}>{c.status === "active" ? "Shown" : "Removed"}</StateDot>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
