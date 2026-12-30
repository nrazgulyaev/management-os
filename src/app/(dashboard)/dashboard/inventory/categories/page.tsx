import { DbStatusNotice } from "@/components/admin/db-status";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { AddInventoryCategoryButton } from "@/components/dashboard/inventory/inventory-add-buttons";
import { InventoryRowActions } from "@/components/dashboard/inventory/inventory-row-actions";
import { listInventoryCategories, listInventoryItems } from "@/features/inventory/services";

export const metadata = { title: "Kinds of items" };
export const dynamic = "force-dynamic";

export default async function CategoriesPage() {
  const [rows, items] = await Promise.all([listInventoryCategories(), listInventoryItems({ status: "active" })]);
  const inside = (id: string) => items.filter((i) => i.categoryId === id).map((i) => i.name);
  const loose = items.filter((i) => !i.categoryId).length;
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/inventory", label: "Stock" }}
        title="Kinds of items"
        lead="Linen, soap, spare parts: they keep a long list in order."
        actions={rows.length > 0 && <AddInventoryCategoryButton />}
      />
      <DbStatusNotice />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No kinds yet" actions={<AddInventoryCategoryButton />}>
          Start with three or four: bed linen, towels, soap and shampoo, spare parts.
        </WorkEmpty>
      ) : (
        <WorkCard title="All kinds" count={rows.length} note={loose > 0 ? `${loose} ${loose === 1 ? "item is" : "items are"} not sorted yet. Choose the kind on the item itself.` : undefined}>
          <ul className="stays suppliers">
            {rows.map((c) => {
              const names = inside(c.id);
              return (
                <li key={c.id} data-past={c.status !== "active" || undefined}>
                  <div className="who">
                    <b>{c.name}</b>
                    <small>
                      Counted in {c.defaultUnit}. {c.isConsumable ? "Used up and bought again" : "Stays for years"}
                    </small>
                  </div>
                  <div className="reach">
                    <span>{names.length === 0 ? "Nothing here yet" : names.length > 3 ? `${names.slice(0, 3).join("; ")} and ${names.length - 3} more` : names.join("; ")}</span>
                  </div>
                  <StateDot tone={c.status === "active" ? "ok" : "quiet"}>{c.status === "active" ? "In use" : "Not used now"}</StateDot>
                  <div className="menu">
                    <InventoryRowActions kind="category" row={{ id: c.id, name: c.name, defaultUnit: c.defaultUnit, isConsumable: c.isConsumable }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
