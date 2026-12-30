import { DbStatusNotice } from "@/components/admin/db-status";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { AddInventoryLocationButton } from "@/components/dashboard/inventory/inventory-add-buttons";
import { InventoryRowActions } from "@/components/dashboard/inventory/inventory-row-actions";
import { PLACE_KIND, said } from "@/components/inventory/words";
import { listInventoryLocations } from "@/features/inventory/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Storage places" };
export const dynamic = "force-dynamic";

export default async function LocationsPage() {
  const [rows, projects, villas] = await Promise.all([listInventoryLocations(), listProjects(), listVillas()]);
  const choices = {
    complexes: projects.map((p) => ({ id: p.id, label: p.name })),
    villas: villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` })),
  };
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Storage places" lead="The main store, villa cupboards, cleaning carts and workshops." actions={rows.length > 0 && <AddInventoryLocationButton {...choices} />} />
      <DbStatusNotice />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No places yet" actions={<AddInventoryLocationButton {...choices} />}>
          Start with the main store, then add a cupboard for each villa.
        </WorkEmpty>
      ) : (
        <WorkCard title="All places" count={rows.length}>
          <ul className="stays suppliers">
            {rows.map((l) => (
              <li key={l.id} data-past={l.status !== "active" || undefined}>
                <div className="who">
                  <b>{l.name}</b>
                  <small>{said(PLACE_KIND, l.locationType)}</small>
                </div>
                <div className="reach">
                  <span>{l.villaCode ? `Villa ${l.villaCode}` : (l.projectName ?? "For all villas")}</span>
                </div>
                <StateDot tone={l.status === "active" ? "ok" : "quiet"}>{l.status === "active" ? "In use" : "Not used now"}</StateDot>
                <div className="menu">
                  <InventoryRowActions
                    kind="location"
                    choices={choices}
                    row={{
                      id: l.id,
                      name: l.name,
                      locationType: l.locationType,
                      at: l.villaId ? `v:${l.villaId}` : l.projectId ? `p:${l.projectId}` : "",
                      description: l.description ?? null,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
