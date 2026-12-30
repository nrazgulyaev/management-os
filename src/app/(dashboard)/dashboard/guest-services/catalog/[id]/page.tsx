import { notFound } from "next/navigation";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { OptionButton } from "@/components/guest-services/option-editor";
import { ServiceEditorForm } from "@/components/guest-services/service-editor";
import { menuPrice, menuSaid } from "@/features/guest-services/service-words";
import { getServiceById, listCategories } from "@/features/guest-services/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Service" };
export const dynamic = "force-dynamic";

export default async function EditServicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const [service, categories, projects, villas] = await Promise.all([getServiceById(id), listCategories(), listProjects(), listVillas()]);
  if (!service) notFound();
  const price = menuPrice(service);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/guest-services/catalog", label: "Service menu" }}
        title={service.name}
        lead={[[price.sum, price.unit].filter(Boolean).join(" "), menuSaid(service.status).label.toLowerCase(), service.villaCode ? `only ${service.villaCode}` : service.projectName && `only ${service.projectName}`]
          .filter(Boolean)
          .join(", ")}
      />
      <div className="svc-cols">
        <ServiceEditorForm
          service={service}
          categories={categories.map((c) => ({ id: c.id, name: c.name }))}
          projects={projects.map((p) => ({ id: p.id, name: p.name }))}
          villas={villas.map((v) => ({ id: v.id, unitCode: v.unitCode, projectName: v.projectName }))}
        />
        <WorkCard title="Choices" count={service.options.length} note="For example 60 or 90 minutes. The guest picks one.">
          {service.options.length === 0 && <p className="case-none">There are no choices: the service has one price.</p>}
          <ul className="money-lines">
            {service.options.map((o) => (
              <li key={o.id} data-muted={o.status !== "active" || undefined}>
                <div>
                  <b>{o.label}</b>
                  <small>{[o.status !== "active" && "Removed", o.isDefault && "Picked from the start", o.description].filter(Boolean).join(", ") || "Guests can pick it"}</small>
                </div>
                <span>{o.priceDeltaMinor === 0n ? "Same price" : formatMoneyMinor(o.priceDeltaMinor, service.currency, { signDisplay: "always" })}</span>
                <OptionButton serviceId={service.id} currency={service.currency} option={o} />
              </li>
            ))}
          </ul>
          <div className="set-go">
            <OptionButton serviceId={service.id} currency={service.currency} />
          </div>
        </WorkCard>
      </div>
    </div>
  );
}
