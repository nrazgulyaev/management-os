import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { PriceAddButton } from "@/components/procurement/price-add";
import { hasPermission, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listInventoryItems, listSuppliers } from "@/features/inventory/services";
import { latestPrices, type SupplierPrice } from "@/features/procurement/prices";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Supplier prices" };
export const dynamic = "force-dynamic";

export default async function PricesPage() {
  const ctx = await requirePermission("procurement.read");
  const organizationId = await requireOrgId();
  const [prices, items, suppliers] = await Promise.all([latestPrices(organizationId), listInventoryItems({ limit: 500 }), listSuppliers()]);
  const active = suppliers.filter((s) => s.status === "active");
  const add = hasPermission(ctx, "procurement.write") && active.length > 0 && items.length > 0 && (
    <PriceAddButton items={items.map((i) => ({ id: i.id, label: i.name }))} suppliers={active.map((s) => ({ id: s.id, label: s.name }))} />
  );

  // Rupiah and dollars are never compared: each currency of an item is its own row.
  const groups = new Map<string, SupplierPrice[]>();
  for (const p of prices) groups.set(`${p.itemId}:${p.currency}`, [...(groups.get(`${p.itemId}:${p.currency}`) ?? []), p]);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Supplier prices" lead="What each supplier asks for the same thing. The best price is filled in when you order." actions={prices.length > 0 && add} />
      <DbStatusNotice />
      {prices.length === 0 ? (
        <WorkEmpty
          photo="villa-pool"
          title="No prices yet"
          actions={
            add || (
              <Link className="btn btn-accent" href={active.length === 0 ? "/dashboard/inventory/suppliers" : "/dashboard/inventory/equipment"}>
                {active.length === 0 ? "Add a supplier" : "Make the equipment list"}
              </Link>
            )
          }
        >
          Ask two or three suppliers for a price and write the answers here. You will see who is cheaper and by how much.
        </WorkEmpty>
      ) : (
        <WorkCard title="Side by side" count={groups.size}>
          <ul className="offers">
            {[...groups].map(([key, list]) => {
              const sorted = [...list].sort((a, b) => (a.priceMinor < b.priceMinor ? -1 : a.priceMinor > b.priceMinor ? 1 : 0));
              const top = Number(sorted.at(-1)!.priceMinor);
              const best = sorted[0]!;
              return (
                <li key={key}>
                  <div className="what">
                    <Link href={`/dashboard/inventory/items/${best.itemId}`}>{best.itemName}</Link>
                    <small>
                      {sorted.length === 1 ? "only one price so far" : top === Number(best.priceMinor) ? "same price everywhere" : `${Math.round((1 - Number(best.priceMinor) / top) * 100)}% cheaper at the best`}
                    </small>
                  </div>
                  <ol>
                    {sorted.map((p, i) => (
                      <li key={p.supplierId} data-best={(i === 0 && sorted.length > 1) || undefined}>
                        <span>{p.supplierName}</span>
                        <i aria-hidden>
                          <u style={{ width: `${Math.max(6, (Number(p.priceMinor) / top) * 100)}%` }} />
                        </i>
                        <b>{formatMoneyMinor(p.priceMinor, p.currency)}</b>
                        <small>{[p.deliveryDays !== null && (p.deliveryDays === 0 ? "same day" : `${p.deliveryDays} ${p.deliveryDays === 1 ? "day" : "days"}`), `asked ${stayDay(baliDate(p.givenAt))}`, p.note].filter(Boolean).join(", ")}</small>
                      </li>
                    ))}
                  </ol>
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
