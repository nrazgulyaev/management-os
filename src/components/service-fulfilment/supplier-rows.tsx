import Link from "next/link";
import { StateDot } from "@/components/dashboard/work-page";
import { CHANNELS, supplierKind, supplierSaid } from "@/features/service-fulfilment/fulfilment-words";
import type { ServiceVendor } from "@/lib/db/schema/service-fulfilment";

/** Suppliers: who they are, how guests rate them, how to reach them. */
export function SupplierRows({ suppliers, action }: { suppliers: ServiceVendor[]; action?: (v: ServiceVendor) => React.ReactNode }) {
  return (
    <ul className="stays svc-people" data-menu={action ? "" : undefined}>
      {suppliers.map((v) => {
        const state = supplierSaid(v.status);
        return (
          <li key={v.id} data-past={v.status === "archived" || undefined}>
            <div className="who">
              <Link href={`/dashboard/service-fulfilment/vendors/${v.id}`}>{v.displayName}</Link>
              <small>{[supplierKind(v.vendorType), v.serviceArea].filter(Boolean).join(", ")}</small>
            </div>
            <Stars average={v.ratingAverage} count={v.ratingCount} />
            <div className="when">
              <b>{v.contactPhone ?? v.contactEmail ?? "No contact yet"}</b>
              <small>{[v.contactName, (v.contactName || v.contactPhone || v.contactEmail) && v.preferredChannel && CHANNELS[v.preferredChannel]].filter(Boolean).join(", ")}</small>
            </div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            {action && <div className="menu">{action(v)}</div>}
          </li>
        );
      })}
    </ul>
  );
}

export function Stars({ average, count }: { average: string | number | null; count?: number }) {
  if (average === null || count === 0) return <span className="svc-stars">No ratings</span>;
  const n = Number(average);
  return (
    <span className="svc-stars" aria-label={`${n.toFixed(1)} of 5`}>
      <i style={{ "--part": `${(n / 5) * 100}%` } as React.CSSProperties} aria-hidden />
      <b>{count === undefined ? n : n.toFixed(1)}</b>
      {count !== undefined && <small>{count === 1 ? "1 guest" : `${count} guests`}</small>}
    </span>
  );
}
