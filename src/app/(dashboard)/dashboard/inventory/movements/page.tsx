import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkHead } from "@/components/dashboard/work-page";
import { MovementTable } from "@/components/inventory/movement-table";
import { MovementAddButton } from "@/components/inventory/movement-add-button";
import {
  listInventoryItems,
  listInventoryLocations,
  listInventoryMovements,
} from "@/features/inventory/services";

export const metadata = { title: "Stock movements" };
export const dynamic = "force-dynamic";

export default async function MovementsPage() {
  const [rows, items, locations] = await Promise.all([
    listInventoryMovements({ limit: 200 }),
    listInventoryItems({ limit: 500 }),
    listInventoryLocations(),
  ]);
  const itemOpts = items.filter((i) => i.status === "active").map((i) => ({
    id: i.id,
    label: `${i.name}${i.sku ? `, ${i.sku}` : ""}`,
  }));
  const locationOpts = locations.filter((l) => l.status === "active").map((l) => ({ id: l.id, label: l.name }));
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/inventory", label: "Stock" }}
        title="Movements"
        lead="Every delivery, use, move and correction."
        actions={<MovementAddButton items={itemOpts} locations={locationOpts} />}
      />
      <DbStatusNotice />
      <MovementTable rows={rows} title="Latest first" />
    </div>
  );
}
