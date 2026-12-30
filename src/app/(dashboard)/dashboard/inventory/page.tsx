import Link from "next/link";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { MovementRows, StockItemRow, stockLevel } from "@/components/inventory/stock-rows";
import { humanize } from "@/lib/display";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";
import { DbStatusNotice } from "@/components/admin/db-status";
import { AddInventoryItemButton } from "@/components/dashboard/inventory/inventory-add-buttons";
import { MovementAddButton } from "@/components/inventory/movement-add-button";
import { PurchaseOrderAddButton } from "@/components/procurement/order-add-button";
import {
  listInventoryCategories,
  listInventoryItems,
  listInventoryLocations,
  listInventoryMovements,
  listLowStockItems,
  listSuppliers,
} from "@/features/inventory/services";
import { listPurchaseOrders } from "@/features/procurement/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { getLastRunByJobKey } from "@/features/jobs/services";
import { safeList } from "@/features/system/db-health";
import { mapPoolAll } from "@/lib/db/map-pool";

export const metadata = { title: "Stock" };
export const dynamic = "force-dynamic";

const PO_OPEN = new Set(["draft", "sent", "confirmed", "partially_received"]);

function money(minor: number, currency: string): string {
  const v = Math.round(minor / 100).toLocaleString("en-GB");
  return `${currency} ${v}`.trim();
}

const shortMoney = (minor: number, currency: string) =>
  `${currency} ${new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(minor / 100).toUpperCase()}`;

export default async function InventoryHomePage() {
  // safeList: an RLS denial / missing relation on any one feed must not 500
  // the whole hub.
  const [
    itemsR,
    lowStockR,
    locationsR,
    recentMovementsR,
    categoriesR,
    suppliersR,
    ordersR,
  ] = await mapPoolAll([
    () => safeList("inventory.items", () => listInventoryItems({ limit: 500 })),
    () => safeList("inventory.lowStock", () => listLowStockItems()),
    () => safeList("inventory.locations", () => listInventoryLocations()),
    () => safeList("inventory.movements", () => listInventoryMovements({ limit: 12 })),
    () => safeList("inventory.categories", () => listInventoryCategories()),
    () => safeList("inventory.suppliers", () => listSuppliers()),
    () => safeList("inventory.orders", () => listPurchaseOrders()),
  ] as const, 4);
  const items = itemsR.value.filter((i) => i.status === "active");
  const lowStock = lowStockR.value.filter((i) => i.status === "active");
  const locations = locationsR.value;
  const recentMovements = recentMovementsR.value;
  const suppliers = suppliersR.value;
  const orders = ordersR.value;
  const categoryOpts = categoriesR.value.filter((c) => c.status === "active").map((c) => ({ id: c.id, label: c.name }));
  const supplierOpts = suppliers.filter((s) => s.status === "active").map((s) => ({ id: s.id, label: s.name }));
  const movementItemOpts = items.map((i) => ({
    id: i.id,
    label: `${i.name}${i.sku ? `, ${i.sku}` : ""}`,
  }));
  const locationOpts = locations.filter((l) => l.status === "active").map((l) => ({ id: l.id, label: l.name }));

  const [projects, villas] = await Promise.all([
    listProjects().catch(() => []),
    listVillas().catch(() => []),
  ]);
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const villaOpts = villas.map((v) => ({
    id: v.id,
    label: `${v.unitCode}, ${v.projectName}`,
  }));
  const lastScanRun = await getLastRunByJobKey("scan_low_stock").catch(() => null);

  const today = baliDate();
  const isLate = (due: string | null) => due !== null && due.slice(0, 10) < today;
  const openOrders = orders
    .filter((o) => PO_OPEN.has(o.status))
    .sort((a, b) => (a.expectedDelivery ?? "9999").localeCompare(b.expectedDelivery ?? "9999"));
  const lateOrders = openOrders.filter((o) => isLate(o.expectedDelivery)).length;

  // One currency at a time: sums in different currencies are never added up.
  const monthOrders = orders.filter((o) => o.status !== "cancelled" && baliDate(new Date(o.createdAt)).slice(0, 7) === today.slice(0, 7));
  const spent = new Map<string, number>();
  for (const o of monthOrders) if (o.currency && o.totalMinor) spent.set(o.currency, (spent.get(o.currency) ?? 0) + Number(o.totalMinor));
  const [mainSpend, ...otherSpend] = [...spent].sort((a, b) => b[1] - a[1]);

  const low = [...lowStock].sort((a, b) => stockLevel(a.totalStock, a.reorderPoint) - stockLevel(b.totalStock, b.reorderPoint));
  const none = low.filter((i) => i.totalStock <= 0).length;
  const enough = Math.max(0, items.length - low.length);

  const orderButton = <PurchaseOrderAddButton suppliers={supplierOpts} projects={projectOpts} villas={villaOpts} />;
  const itemButton = <AddInventoryItemButton categories={categoryOpts} suppliers={supplierOpts} className="btn btn-secondary" />;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard", label: "Home" }}
        title="Stock"
        lead="Towels, linen, amenities and spare parts: what is left and what to buy."
        actions={
          items.length > 0 && (
            <>
              <MovementAddButton items={movementItemOpts} locations={locationOpts} className="btn btn-secondary" />
              {itemButton}
              {orderButton}
            </>
          )
        }
      />
      <DbStatusNotice />
      {items.length === 0 && orders.length === 0 ? (
        <WorkEmpty photo="villa-hillside" title="The store is empty" actions={<><Link className="btn btn-accent" href="/dashboard/inventory/equipment">Equip the villas</Link>{itemButton}</>}>
          Start with the list of what every villa must have, or add the things you buy again and again. For each one you set the amount at which it is time to order, and this page tells you when.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Enough on the shelf",
              value: `${enough} of ${items.length}`,
              share: items.length > 0 ? enough / items.length : 1,
              sub: low.length === 0 ? "Nothing to buy today" : `${low.length} to buy soon`,
            }}
            rest={[
              { label: "None left", value: none, sub: none > 0 ? "order today" : "nothing has run out", tone: none > 0 ? "danger" : undefined },
              {
                label: "On the way",
                value: openOrders.length,
                sub: lateOrders > 0 ? `${lateOrders} past the date` : openOrders.length > 0 ? "all on time" : "no open orders",
                tone: lateOrders > 0 ? "danger" : undefined,
              },
              {
                label: "Ordered this month",
                value: mainSpend ? shortMoney(mainSpend[1], mainSpend[0]) : "Nothing",
                sub: otherSpend.length > 0 ? `and ${otherSpend.map(([c, v]) => shortMoney(v, c)).join(", ")}` : `${monthOrders.length} ${monthOrders.length === 1 ? "order" : "orders"}`,
              },
            ]}
          />

          <div className="stock-cols">
            <WorkCard
              title="Buy soon"
              count={low.length}
              aside={<Link className="btn btn-ghost btn-sm" href="/dashboard/inventory/items">All items</Link>}
            >
              {low.length === 0 ? (
                <p className="case-none">Everything is above its buying limit.</p>
              ) : (
                <ul className="stays stock">
                  {low.slice(0, 8).map((i) => (
                    <StockItemRow key={i.id} item={i} />
                  ))}
                </ul>
              )}
              {lastScanRun && <p className="case-none">Last checked {stayMoment(lastScanRun.startedAt)}.</p>}
            </WorkCard>

            <WorkCard
              title="On the way"
              count={openOrders.length}
              aside={<Link className="btn btn-ghost btn-sm" href="/dashboard/procurement/orders">All orders</Link>}
            >
              {openOrders.length === 0 ? (
                <p className="case-none">No open orders.</p>
              ) : (
                <ul className="orders">
                  {openOrders.slice(0, 5).map((o) => {
                    const late = isLate(o.expectedDelivery);
                    return (
                      <li key={o.id} data-late={late || undefined}>
                        <Link href={`/dashboard/procurement/orders/${o.id}`}>{o.supplierName ?? o.poCode}</Link>
                        <span>{o.totalMinor !== null && o.currency ? money(Number(o.totalMinor), o.currency) : "No total"}</span>
                        <small>
                          {!o.expectedDelivery ? "No delivery date" : late ? `Expected ${stayDay(o.expectedDelivery)}, late` : `Arrives ${stayDay(o.expectedDelivery)}`}
                        </small>
                        <StateDot tone={late ? "danger" : o.status === "draft" ? "quiet" : "ok"}>{humanize(o.status)}</StateDot>
                      </li>
                    );
                  })}
                </ul>
              )}
            </WorkCard>
          </div>

          <WorkCard
            id="movements"
            title="What moved lately"
            aside={<Link className="btn btn-ghost btn-sm" href="/dashboard/inventory/movements">All movements</Link>}
          >
            {recentMovements.length === 0 ? <p className="case-none">Nothing has moved yet.</p> : <MovementRows rows={recentMovements} today={today} />}
          </WorkCard>
          <WorkLinks
            label="More about stock"
            links={[
              { href: "/dashboard/inventory/equipment", label: "Villa equipment" },
              { href: "/dashboard/procurement", label: "Purchases" },
              { href: "/dashboard/inventory/prices", label: "Supplier prices" },
              { href: "/dashboard/inventory/stock", label: "Stock by place" },
              { href: "/dashboard/inventory/counts", label: "Counts" },
              { href: "/dashboard/inventory/suppliers", label: "Suppliers" },
              { href: "/dashboard/inventory/locations", label: "Storage places" },
              { href: "/dashboard/inventory/categories", label: "Kinds of items" },
            ]}
          />
        </>
      )}
    </div>
  );
}
