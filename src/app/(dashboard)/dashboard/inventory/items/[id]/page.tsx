import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import { FigureStrip, WorkHead } from "@/components/dashboard/work-page";
import { stockLevel, stockState } from "@/components/inventory/stock-rows";
import { ITEM_KIND, said } from "@/components/inventory/words";
import { StockTable } from "@/components/inventory/stock-table";
import { MovementTable } from "@/components/inventory/movement-table";
import { DbStatusNotice } from "@/components/admin/db-status";
import {
  getInventoryItemById,
  listInventoryMovements,
  listStockLevels,
} from "@/features/inventory/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata = { title: "Inventory item" };
export const dynamic = "force-dynamic";

export default async function ItemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const item = await getInventoryItemById(id);
  if (!item) notFound();
  const [stock, movements] = await Promise.all([
    listStockLevels({ itemId: id }),
    listInventoryMovements({ itemId: id, limit: 50 }),
  ]);

  const state = stockState(item.totalStock, item.reorderPoint);
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/inventory/items", label: "Items" }}
        title={item.name}
        lead={[said(ITEM_KIND, item.itemType), item.brand, item.sku].filter(Boolean).join(", ")}
      />
      <DbStatusNotice />
      <FigureStrip
        lead={{ label: state.label, value: `${item.totalStock.toLocaleString("en-GB")} ${item.unit}`, share: stockLevel(item.totalStock, item.reorderPoint), sub: "In all places together" }}
        rest={[
          { label: "Buy at", value: item.reorderPoint ?? "Not set", sub: item.reorderQuantity ? `${item.reorderQuantity.toLocaleString("en-GB")} ${item.unit} at a time` : "no usual amount" },
          {
            label: "Price",
            value: item.unitCostMinor !== null && item.currency ? formatMoneyMinor(item.unitCostMinor, item.currency) : "Not set",
            sub: item.ownerChargeable ? "the owner pays" : "the company pays",
          },
          { label: "Supplier", value: item.defaultSupplierName ?? "Not set", sub: item.status === "active" ? "in use" : humanize(item.status).toLowerCase() },
        ]}
      />
      <StockTable rows={stock} title="Where it is" />
      <MovementTable rows={movements} title="What moved" />
    </div>
  );
}
