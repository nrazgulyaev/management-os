import * as React from "react";
import Link from "next/link";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import type { InventoryItemRow, MovementRow } from "@/features/inventory/services";
import { humanize } from "@/lib/display";
import { ITEM_KIND, said } from "@/components/inventory/words";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";

/** Stock as rows: the tile on the left fills up as the shelf does. */

export function stockState(quantity: number, reorderPoint: number | null): { tone: Tone; label: string } {
  if (quantity <= 0) return { tone: "danger", label: "None left" };
  if (reorderPoint !== null && quantity <= reorderPoint) return { tone: "warn", label: "Running low" };
  return { tone: "ok", label: "Enough" };
}

/** The buying limit is set for the item, so a shelf is judged by what is left everywhere together. */
export function stockByItem(rows: { itemId: string; quantity: number; reorderPoint: number | null }[]) {
  const items = new Map<string, { quantity: number; reorderPoint: number | null }>();
  for (const r of rows) items.set(r.itemId, { quantity: (items.get(r.itemId)?.quantity ?? 0) + r.quantity, reorderPoint: r.reorderPoint });
  return items;
}

/** Half full at the reorder point, so that "time to buy" is visible at a glance. */
export function stockLevel(quantity: number, reorderPoint: number | null): number {
  if (quantity <= 0) return 0;
  if (!reorderPoint || reorderPoint <= 0) return 1;
  return Math.min(1, quantity / (reorderPoint * 2));
}

const amount = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 2 });

export function StockTile({ quantity, reorderPoint, unit, tone }: { quantity: number; reorderPoint: number | null; unit: string; tone?: Tone }) {
  return (
    <span className="stock-tile" data-tone={tone ?? stockState(quantity, reorderPoint).tone}>
      <i style={{ height: `${Math.round(stockLevel(quantity, reorderPoint) * 100)}%` }} aria-hidden />
      <b>{amount(quantity)}</b>
      <small>{unit}</small>
    </span>
  );
}

export function StockItemRow({ item, menu }: { item: InventoryItemRow; menu?: React.ReactNode }) {
  const state = stockState(item.totalStock, item.reorderPoint);
  return (
    <li>
      <StockTile quantity={item.totalStock} reorderPoint={item.reorderPoint} unit={item.unit} />
      <div className="who">
        <Link href={`/dashboard/inventory/items/${item.id}`}>{item.name}</Link>
        <small>{[said(ITEM_KIND, item.itemType), item.brand, item.sku].filter(Boolean).join(" · ")}</small>
      </div>
      <div className="when">
        <b>{item.reorderPoint !== null ? `Buy at ${amount(item.reorderPoint)}` : "No buying limit"}</b>
        <small>{item.defaultSupplierName ?? "No supplier yet"}</small>
      </div>
      <StateDot tone={state.tone}>{state.label}</StateDot>
      {menu && <div className="menu">{menu}</div>}
    </li>
  );
}

const MOVED: Record<string, { label: string; tone: Tone }> = {
  receive: { label: "Received", tone: "ok" },
  consume: { label: "Used", tone: "quiet" },
  transfer: { label: "Moved", tone: "quiet" },
  adjust: { label: "Corrected", tone: "warn" },
  count_correction: { label: "Corrected after a count", tone: "warn" },
  damage: { label: "Damaged", tone: "danger" },
  write_off: { label: "Written off", tone: "danger" },
  return_to_supplier: { label: "Sent back", tone: "warn" },
};

export const moved = (type: string) => MOVED[type] ?? { label: humanize(type), tone: "quiet" as Tone };

function sign(m: MovementRow): string {
  if (m.fromLocationName && !m.toLocationName) return "−";
  if (m.toLocationName && !m.fromLocationName) return "+";
  return "";
}

function route(m: MovementRow): string {
  if (m.fromLocationName && m.toLocationName) return `${m.fromLocationName} to ${m.toLocationName}`;
  if (m.fromLocationName) return `From ${m.fromLocationName}`;
  return m.toLocationName ? `To ${m.toLocationName}` : "No place given";
}

/** Movements by day, newest first. */
export function MovementRows({ rows, today = baliDate() }: { rows: MovementRow[]; today?: string }) {
  const days: { day: string; rows: MovementRow[] }[] = [];
  for (const m of rows) {
    const day = baliDate(new Date(m.createdAt));
    const last = days[days.length - 1];
    if (last?.day === day) last.rows.push(m);
    else days.push({ day, rows: [m] });
  }
  return (
    <>
      {days.map((d) => (
        <div className="work-group" key={d.day}>
          <h3>{d.day === today ? "Today" : stayDay(d.day)}</h3>
          <ul className="moves">
            {d.rows.map((m) => (
              <li key={m.id}>
                <b className="n">
                  {sign(m)}
                  {amount(Math.abs(m.quantity))}
                </b>
                <div>
                  <b>{m.itemName}</b>
                  <small>{[route(m), m.reason].filter(Boolean).join(". ")}</small>
                </div>
                <StateDot tone={moved(m.movementType).tone}>{moved(m.movementType).label}</StateDot>
                <small className="at">
                  {stayMoment(m.createdAt).split(", ").pop()}
                  {m.createdByName ? `, ${m.createdByName}` : ""}
                </small>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
