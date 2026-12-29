import Link from "next/link";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { StockTile, stockByItem, stockState } from "@/components/inventory/stock-rows";
import type { StockLevelRow } from "@/features/inventory/services";

/** What lies where: one group per place. */
export function StockTable({ rows, title = "By place" }: { rows: StockLevelRow[]; title?: string }) {
  const items = stockByItem(rows);
  const one = items.size === 1; // the page of one item: the places are the rows
  const places = new Map<string, { name: string; villa: string | null; rows: StockLevelRow[] }>();
  for (const r of rows) {
    const place = places.get(r.locationId) ?? { name: r.locationName, villa: r.villaCode, rows: [] };
    place.rows.push(r);
    places.set(r.locationId, place);
  }
  return (
    <WorkCard title={title}>
      {rows.length === 0 && <p className="case-none">Nothing is stored anywhere yet. Receive a delivery to fill the shelves.</p>}
      {[...places].map(([id, place]) => (
        <div className={one ? undefined : "work-group"} key={id}>
          {!one && (
            <h3>
              {place.name} <span>{place.villa ?? place.rows.length}</span>
            </h3>
          )}
          <ul className="stays stock">
            {place.rows.map((r) => {
              const total = items.get(r.itemId)!;
              const all = stockState(total.quantity, total.reorderPoint);
              const state = r.quantity <= 0 && total.quantity > 0 ? { tone: "quiet" as const, label: "None here" } : all;
              return (
                <li key={r.itemId}>
                  <StockTile quantity={r.quantity} reorderPoint={r.reorderPoint} unit={r.itemUnit} tone={state.tone} />
                  <div className="who">
                    {one ? <b>{place.name}</b> : <Link href={`/dashboard/inventory/items/${r.itemId}`}>{r.itemName}</Link>}
                    <small>{one ? (place.villa ? `Villa ${place.villa}` : "Shared") : r.itemSku}</small>
                  </div>
                  <div className="when">
                    <b>{r.reservedQuantity > 0 ? `${r.reservedQuantity.toLocaleString("en-GB")} set aside` : r.quantity > 0 ? "All free to use" : "Empty shelf"}</b>
                    <small>{total.quantity.toLocaleString("en-GB")} in all places</small>
                  </div>
                  <StateDot tone={state.tone}>{state.label}</StateDot>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </WorkCard>
  );
}
