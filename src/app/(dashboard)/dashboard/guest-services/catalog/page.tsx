import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { ServiceAddButton } from "@/components/guest-services/service-add-button";
import { ServiceEditButton } from "@/components/guest-services/service-edit-button";
import { ServiceMenu } from "@/components/guest-services/service-menu";
import { listAllCatalogServices, listCategories, type CatalogServiceRow } from "@/features/guest-services/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Service menu" };
export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const [services, categories, villas, projects] = await Promise.all([listAllCatalogServices({ limit: 500 }), listCategories(), listVillas(), listProjects()]);
  const lists = {
    categories: categories.map((c) => ({ id: c.id, name: c.name })),
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
    villas: villas.map((v) => ({ id: v.id, unitCode: v.unitCode, projectName: v.projectName })),
  };
  // Groups stand in the order the guest sees them, services without a group come last.
  const place = new Map(categories.map((c, i) => [c.id, i]));
  const sorted = [...services].sort((a, b) => (place.get(a.categoryId ?? "") ?? 999) - (place.get(b.categoryId ?? "") ?? 999));
  const active = sorted.filter((s) => s.status === "active");
  const paused = sorted.filter((s) => s.status === "paused");
  const removed = sorted.filter((s) => s.status === "archived");
  const add = <ServiceAddButton {...lists} known={services.map((s) => ({ name: s.name, serviceKey: s.serviceKey }))} />;
  const edit = (s: CatalogServiceRow) => <ServiceEditButton service={s} {...lists} />;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/guest-services", label: "Guest services" }} title="Service menu" lead="What guests can order from their stay page, and for how much." actions={services.length > 0 && add} />
      {services.length === 0 ? (
        <WorkEmpty photo="villa-pool" title="The menu is empty" actions={add}>
          Start with what guests ask for most: a ride from the airport, a massage, breakfast at the villa.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Guests can order", value: active.filter((s) => s.guestVisible).length, sub: `In ${new Set(active.map((s) => s.categoryId)).size} groups` }}
            rest={[
              { label: "Price on request", value: active.filter((s) => s.pricingModel === "quote_required").length, sub: "You name it for each order" },
              { label: "For one villa only", value: active.filter((s) => s.villaId).length, sub: "Replace the general ones there" },
              { label: "Paused", value: paused.length, sub: "Guests do not see them" },
            ]}
          />
          <WorkCard title="Menu" count={active.length} aside={<Link href="/dashboard/guest-services/categories">Groups</Link>}>
            {active.length > 0 ? <ServiceMenu services={active} action={edit} /> : <p className="case-none">Nothing is on the menu now.</p>}
            {[
              { title: "Paused", rows: paused },
              { title: "Removed", rows: removed },
            ]
              .filter((g) => g.rows.length > 0)
              .map((g) => (
                <details key={g.title} className="work-group">
                  <summary>
                    {g.title} <span>{g.rows.length}</span>
                  </summary>
                  <ServiceMenu services={g.rows} action={edit} />
                </details>
              ))}
          </WorkCard>
        </>
      )}
    </div>
  );
}
