import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { orderLate, orderState, sumByCurrency } from "@/components/procurement/purchase-rows";
import { ReceiveLineForm } from "@/components/procurement/receive-line-form";
import { OrderActions } from "@/components/procurement/order-actions";
import { PurchaseOrderLineAddButton } from "@/components/procurement/order-line-add-button";
import { DbStatusNotice } from "@/components/admin/db-status";
import { getPurchaseOrderById } from "@/features/procurement/services";
import { listInventoryLocations, listInventoryItems } from "@/features/inventory/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Purchase order" };
export const dynamic = "force-dynamic";

const FLOW = ["draft", "sent", "confirmed", "received"] as const;
const STEP: Record<(typeof FLOW)[number], string> = { draft: "Written", sent: "Sent to the supplier", confirmed: "Supplier agreed", received: "Arrived" };

export default async function PurchaseOrderDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const po = await getPurchaseOrderById(id);
  if (!po) notFound();
  const locations = await listInventoryLocations();
  const ctx = await getCurrentUserContext();
  const canApprove = hasPermission(ctx, "procurement.approve");
  const canWrite = hasPermission(ctx, "procurement.write");
  const lineEditable = !["received", "cancelled"].includes(po.status);
  const items = canWrite && lineEditable ? await listInventoryItems() : [];
  const itemOptions = items.map((i) => ({
    id: i.id,
    label: i.sku ? `${i.name}, ${i.sku}` : i.name,
  }));

  const today = baliDate();
  const late = orderLate(po, today);
  const state = orderState(po.status);
  const at = po.status === "partially_received" ? 2 : FLOW.indexOf(po.status as (typeof FLOW)[number]);
  const arrivedLines = po.lines.filter((l) => l.quantityReceived >= l.quantityOrdered).length;

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: "/dashboard/procurement/orders", label: "Orders" }}
        title={po.supplierName ?? "No supplier yet"}
        lead={`Order ${po.poCode}, ${state.label.toLowerCase()}`}
        actions={<OrderActions id={po.id} status={po.status} canApprove={canApprove} />}
      />
      <DbStatusNotice />

      <FigureStrip
        lead={{
          label: "Order total",
          value: po.totalMinor ? sumByCurrency([{ minor: po.totalMinor, currency: po.currency }]) : "No sum yet",
          share: po.lines.length > 0 ? arrivedLines / po.lines.length : undefined,
          sub: po.lines.length > 0 ? `${arrivedLines} of ${po.lines.length} items arrived in full` : "No items yet",
        }}
        rest={[
          {
            label: "Delivery",
            value: po.receivedAt ? stayDay(baliDate(new Date(po.receivedAt))) : po.expectedDelivery ? stayDay(po.expectedDelivery) : "No date",
            sub: po.receivedAt ? "arrived" : late ? "late" : po.expectedDelivery ? "expected" : "ask the supplier",
            tone: late ? "danger" : undefined,
          },
          { label: "Written", value: stayDay(baliDate(new Date(po.createdAt))), sub: po.projectName ?? "for all villas" },
        ]}
      />

      {po.status === "cancelled" ? (
        <WorkCard title="Cancelled">
          <p className="case-none">Nothing more will arrive on this order.</p>
        </WorkCard>
      ) : (
        <ol className="buy-steps" aria-label="Where the order is">
          {FLOW.map((step, i) => (
            <li key={step} data-on={i <= at || undefined} aria-current={i === at ? "step" : undefined}>
              {STEP[step]}
            </li>
          ))}
        </ol>
      )}

      <WorkCard
        title="Items"
        count={po.lines.length > 0 ? po.lines.length : undefined}
        aside={canWrite && lineEditable && <PurchaseOrderLineAddButton purchaseOrderId={po.id} items={itemOptions} currency={po.currency ?? "USD"} />}
      >
        {po.lines.length === 0 ? (
          <p className="case-none">Add what you are buying: the item, how much and the price.</p>
        ) : (
          <ul className="stays lines">
            {po.lines.map((l) => (
              <li key={l.id}>
                <div className="who">
                  <b>{l.description}</b>
                  <small>{l.unitCostMinor !== null && l.currency ? `${formatMoneyMinor(l.unitCostMinor, l.currency)} per ${l.unit}` : "no price yet"}</small>
                </div>
                <div className="when">
                  <b>
                    {l.quantityReceived.toLocaleString("en-GB")} of {l.quantityOrdered.toLocaleString("en-GB")} {l.unit}
                  </b>
                  <small>arrived</small>
                </div>
                {po.status !== "cancelled" && (
                  <ReceiveLineForm
                    poId={po.id}
                    lineId={l.id}
                    outstanding={l.quantityOrdered - l.quantityReceived}
                    unit={l.unit}
                    locations={locations.map((loc) => ({ id: loc.id, label: loc.name }))}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </WorkCard>

      {po.notes && (
        <WorkCard title="Notes">
          <p className="case-text">{po.notes}</p>
        </WorkCard>
      )}
    </div>
  );
}
