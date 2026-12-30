import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { AddInventoryItemButton } from "@/components/dashboard/inventory/inventory-add-buttons";
import { InventoryRowActions } from "@/components/dashboard/inventory/inventory-row-actions";
import { StockItemRow, stockState } from "@/components/inventory/stock-rows";
import { listInventoryItems } from "@/features/inventory/services";

export const metadata = { title: "Stock items" };
export const dynamic = "force-dynamic";

export default async function InventoryItemsPage() {
  const items = await listInventoryItems({ limit: 500 });
  const isLow = (i: (typeof items)[number]) => stockState(i.totalStock, i.reorderPoint).tone !== "ok";
  const groups = [
    { label: "Buy soon", rows: items.filter(isLow) },
    { label: "Enough", rows: items.filter((i) => !isLow(i)) },
  ].filter((g) => g.rows.length > 0);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Items" lead="Everything you keep in store, what runs out first on top." actions={items.length > 0 && <AddInventoryItemButton />} />
      <DbStatusNotice />
      {items.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="No items yet" actions={<AddInventoryItemButton />}>
          Start with what runs out most often: towels, shower gel, coffee.
        </WorkEmpty>
      ) : (
        <WorkCard title="All items" count={items.length}>
          {groups.map(({ label, rows }) => {
            return (
              <div className="work-group" key={label}>
                <h3>
                  {label} <span>{rows.length}</span>
                </h3>
                <ul className="stays stock">
                  {rows.map((i) => (
                    <StockItemRow
                      key={i.id}
                      item={i}
                      menu={
                        <InventoryRowActions
                          kind="item"
                          row={{
                            id: i.id,
                            name: i.name,
                            sku: i.sku ?? null,
                            unit: i.unit,
                            itemType: i.itemType,
                            description: i.description ?? null,
                            brand: i.brand ?? null,
                          }}
                        />
                      }
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </WorkCard>
      )}
    </div>
  );
}
