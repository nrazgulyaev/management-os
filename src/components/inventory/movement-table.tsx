import { WorkCard } from "@/components/dashboard/work-page";
import { MovementRows } from "@/components/inventory/stock-rows";
import type { MovementRow } from "@/features/inventory/services";

export function MovementTable({ rows, title = "Movements" }: { rows: MovementRow[]; title?: string }) {
  return (
    <WorkCard title={title} count={rows.length}>
      {rows.length === 0 ? (
        <p className="case-none">Nothing has moved yet. Receive a delivery and it shows up here.</p>
      ) : (
        <MovementRows rows={rows} />
      )}
    </WorkCard>
  );
}
