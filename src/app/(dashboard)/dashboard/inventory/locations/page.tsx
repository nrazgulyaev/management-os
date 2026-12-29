import { DbStatusNotice } from "@/components/admin/db-status";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { AddInventoryLocationButton } from "@/components/dashboard/inventory/inventory-add-buttons";
import { InventoryRowActions } from "@/components/dashboard/inventory/inventory-row-actions";
import { listInventoryLocations } from "@/features/inventory/services";
import { humanize } from "@/lib/display";

export const metadata = { title: "Storage places" };
export const dynamic = "force-dynamic";

export default async function LocationsPage() {
  const rows = await listInventoryLocations();
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Storage places" lead="The main store, villa cupboards, cleaning carts and workshops." actions={rows.length > 0 && <AddInventoryLocationButton />} />
      <DbStatusNotice />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No places yet" actions={<AddInventoryLocationButton />}>
          Start with the main store, then add a cupboard for each villa.
        </WorkEmpty>
      ) : (
        <WorkCard title="All places" count={rows.length}>
          <ul className="stays suppliers">
            {rows.map((l) => (
              <li key={l.id} data-past={l.status !== "active" || undefined}>
                <div className="who">
                  <b>{l.name}</b>
                  <small>{humanize(l.locationType)}</small>
                </div>
                <div className="reach">
                  <span>{l.villaCode ? `Villa ${l.villaCode}` : (l.projectName ?? "For all villas")}</span>
                </div>
                <StateDot tone={l.status === "active" ? "ok" : "quiet"}>{humanize(l.status)}</StateDot>
                <div className="menu">
                  <InventoryRowActions
                    kind="location"
                    row={{
                      id: l.id,
                      name: l.name,
                      locationType: l.locationType,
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
