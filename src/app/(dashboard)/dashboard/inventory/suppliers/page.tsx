import { DbStatusNotice } from "@/components/admin/db-status";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { AddSupplierButton } from "@/components/dashboard/inventory/inventory-add-buttons";
import { InventoryRowActions } from "@/components/dashboard/inventory/inventory-row-actions";
import { SUPPLIER_KIND, said } from "@/components/inventory/words";
import { listSuppliers } from "@/features/inventory/services";

export const metadata = { title: "Suppliers" };
export const dynamic = "force-dynamic";

export default async function SuppliersPage() {
  const rows = await listSuppliers();
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Suppliers" lead="Who you buy from and how to reach them." actions={rows.length > 0 && <AddSupplierButton />} />
      <DbStatusNotice />
      {rows.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No suppliers yet" actions={<AddSupplierButton />}>
          Add the companies you order linen, amenities and repairs from.
        </WorkEmpty>
      ) : (
        <WorkCard title="All suppliers" count={rows.length}>
          <ul className="stays suppliers">
            {rows.map((s) => (
              <li key={s.id} data-past={s.status !== "active" || undefined}>
                <div className="who">
                  <b>{s.name}</b>
                  <small>{[said(SUPPLIER_KIND, s.supplierType), s.country].filter(Boolean).join(", ")}</small>
                </div>
                <div className="reach">
                  {s.phone && <a href={`tel:${s.phone.replace(/[^+\d]/g, "")}`}>{s.phone}</a>}
                  {s.email && <a href={`mailto:${s.email}`}>{s.email}</a>}
                  {!s.phone && !s.email && <span>No contacts yet</span>}
                </div>
                <StateDot tone={s.status === "active" ? "ok" : "quiet"}>{s.status === "active" ? "We buy here" : "Not used now"}</StateDot>
                <div className="menu">
                  <InventoryRowActions kind="supplier" row={s} />
                </div>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
