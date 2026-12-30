import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkHead } from "@/components/dashboard/work-page";
import { StockTable } from "@/components/inventory/stock-table";
import { stockByItem, stockState } from "@/components/inventory/stock-rows";
import { listStockLevels } from "@/features/inventory/services";

export const metadata = { title: "Stock by place" };
export const dynamic = "force-dynamic";

export default async function StockPage() {
  const rows = await listStockLevels();
  const items = [...stockByItem(rows).values()];
  const tone = (t: string) => items.filter((i) => stockState(i.quantity, i.reorderPoint).tone === t).length;
  const enough = tone("ok");
  const low = tone("warn");
  const out = tone("danger");
  const reserved = rows.filter((r) => r.reservedQuantity > 0).length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Stock by place" lead="What lies in the main store, in the villas and on the carts." />
      <DbStatusNotice />
      {rows.length > 0 && (
        <FigureStrip
          lead={{ label: "Items with enough", value: `${enough} of ${items.length}`, share: enough / items.length, sub: `In ${new Set(rows.map((r) => r.locationId)).size} places` }}
          rest={[
            { label: "None left", value: out, sub: out > 0 ? "order today" : "nothing has run out", tone: out > 0 ? "danger" : undefined },
            { label: "Running low", value: low, sub: "at or under the buying limit" },
            { label: "Set aside", value: reserved, sub: "partly kept for a job" },
          ]}
        />
      )}
      <StockTable rows={rows} />
    </div>
  );
}
