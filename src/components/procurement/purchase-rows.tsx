import * as React from "react";
import Link from "next/link";
import { DateTile, StateDot, type Tone } from "@/components/dashboard/work-page";
import type { PurchaseOrderRow, PurchaseRequestRow } from "@/features/procurement/services";
import { humanize } from "@/lib/display";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate, stayDay } from "@/lib/stay-dates";

/** Purchases as rows: requests wait for a yes, orders wait for a delivery. */

const ORDER: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Not sent yet", tone: "quiet" },
  sent: { label: "Sent", tone: "warn" },
  confirmed: { label: "On the way", tone: "ok" },
  partially_received: { label: "Part arrived", tone: "warn" },
  received: { label: "Arrived", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
};

const REQUEST: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "quiet" },
  submitted: { label: "Needs a yes", tone: "warn" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Declined", tone: "danger" },
  ordered: { label: "Ordered", tone: "quiet" },
  received: { label: "Arrived", tone: "quiet" },
  cancelled: { label: "Cancelled", tone: "quiet" },
};

export const orderState = (status: string) => ORDER[status] ?? { label: humanize(status), tone: "quiet" as Tone };
export const requestState = (status: string) => REQUEST[status] ?? { label: humanize(status), tone: "quiet" as Tone };
export const orderOpen = (status: string) => !["received", "cancelled"].includes(status);
export const requestOpen = (status: string) => !["ordered", "received", "cancelled", "rejected"].includes(status);

/** Sent to the supplier and still not here after the promised day. */
export function orderLate(order: { status: string; expectedDelivery: string | null }, today: string): boolean {
  return ["sent", "confirmed", "partially_received"].includes(order.status) && order.expectedDelivery !== null && order.expectedDelivery < today;
}

export function purchaseSum(minor: bigint | null, currency: string | null): string {
  return minor !== null && minor > 0n && currency ? formatMoneyMinor(minor, currency) : "No sum yet";
}

/** One figure per currency: sums in different currencies are never added up. */
export function sumByCurrency(rows: { minor: bigint | null; currency: string | null }[]): string {
  const sums = new Map<string, bigint>();
  for (const r of rows) if (r.minor !== null && r.minor > 0n && r.currency) sums.set(r.currency, (sums.get(r.currency) ?? 0n) + r.minor);
  if (sums.size === 0) return "0";
  return [...sums]
    .map(([currency, minor]) => `${currency} ${new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(Number(minor) / 100).toUpperCase()}`)
    .join(" + ");
}

const items = (n: number) => n > 0 && `${n} ${n === 1 ? "item" : "items"}`;

export function OrderRow({ order, today }: { order: PurchaseOrderRow; today: string }) {
  const late = orderLate(order, today);
  const state = orderState(order.status);
  return (
    <li data-past={!orderOpen(order.status) || undefined}>
      <DateTile iso={order.expectedDelivery ?? baliDate(new Date(order.createdAt))} tone={late ? "danger" : undefined} />
      <div className="who">
        <Link href={`/dashboard/procurement/orders/${order.id}`}>{order.supplierName ?? "No supplier yet"}</Link>
        <small>{[order.poCode, items(order.lineCount), order.projectName].filter(Boolean).join(", ")}</small>
      </div>
      <div className="when">
        <b data-late={late || undefined}>
          {order.receivedAt
            ? `Arrived ${stayDay(baliDate(new Date(order.receivedAt)))}`
            : order.expectedDelivery
              ? `${late ? "Was due" : "Due"} ${stayDay(order.expectedDelivery)}`
              : "No delivery date"}
        </b>
        <small>created {stayDay(baliDate(new Date(order.createdAt)))}</small>
      </div>
      <StateDot tone={late ? "danger" : state.tone}>{late ? "Late" : state.label}</StateDot>
      <div className="sum">{purchaseSum(order.totalMinor, order.currency)}</div>
    </li>
  );
}

export function RequestRow({ request, today }: { request: PurchaseRequestRow; today: string }) {
  const state = requestState(request.status);
  const open = requestOpen(request.status);
  const late = open && request.requiredBy !== null && request.requiredBy < today;
  const urgent = open && ["urgent", "high", "critical"].includes(request.priority);
  return (
    <li data-past={!open || undefined}>
      <DateTile iso={request.requiredBy ?? baliDate(new Date(request.createdAt))} tone={late ? "danger" : undefined} />
      <div className="who">
        <Link href={`/dashboard/procurement/requests/${request.id}`}>{request.title}</Link>
        <small>{[request.requestCode, items(request.lineCount), request.requestedByName].filter(Boolean).join(", ")}</small>
      </div>
      <div className="when">
        <b data-late={late || undefined}>{request.requiredBy ? `Needed by ${stayDay(request.requiredBy)}` : "No date set"}</b>
        <small>{urgent ? `${humanize(request.priority)} priority` : (request.supplierName ?? "no supplier yet")}</small>
      </div>
      <StateDot tone={state.tone}>{state.label}</StateDot>
      <div className="sum">{purchaseSum(request.totalEstimatedMinor, request.currency)}</div>
    </li>
  );
}
