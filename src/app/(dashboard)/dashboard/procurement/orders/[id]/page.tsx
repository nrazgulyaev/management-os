import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { LineEditor, PaidActions, PayOrder } from "@/components/procurement/purchase-client";
import { forVillas, orderLate, orderState, purchaseSum, sumByCurrency, Trail } from "@/components/procurement/purchase-rows";
import { ReceiveLineForm } from "@/components/procurement/receive-line-form";
import { OrderActions } from "@/components/procurement/order-actions";
import { PurchaseOrderLineAddButton } from "@/components/procurement/order-line-add-button";
import { DbStatusNotice } from "@/components/admin/db-status";
import { getPurchaseLimit } from "@/features/procurement/limit";
import { orderMessage, orderNeedsYes, PAYS, whatsappNumber } from "@/features/procurement/purchase-pure";
import { getPurchaseOrderById } from "@/features/procurement/services";
import { listInventoryLocations, listInventoryItems } from "@/features/inventory/services";
import { listProjects } from "@/features/projects/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema/saas";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Purchase order" };
export const dynamic = "force-dynamic";

const METHOD: Record<string, string> = { transfer: "bank transfer", cash: "cash", card: "card", other: "another way" };

export default async function PurchaseOrderDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const po = await getPurchaseOrderById(id);
  if (!po) notFound();
  const organizationId = await requireOrgId();
  const [locations, ctx, limit, projects, [company]] = await Promise.all([
    listInventoryLocations(),
    getCurrentUserContext(),
    getPurchaseLimit(organizationId),
    listProjects(),
    getDb()?.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, organizationId)) ?? [],
  ]);
  const canApprove = hasPermission(ctx, "procurement.approve");
  const canWrite = hasPermission(ctx, "procurement.write");
  const lineEditable = po.status === "draft";
  const items = canWrite && lineEditable ? await listInventoryItems() : [];
  const itemOptions = items.map((i) => ({
    id: i.id,
    label: i.sku ? `${i.name}, ${i.sku}` : i.name,
  }));

  const today = baliDate();
  const late = orderLate(po, today);
  const state = orderState(po.status);
  const unpriced = po.lines.some((l) => l.unitCostMinor === null);
  const needsYes = po.status === "draft" && po.lines.length > 0 && orderNeedsYes(limit, { totalMinor: po.totalMinor, currency: po.currency, unpriced, approvedMinor: po.approvedMinor });
  const phone = whatsappNumber(po.supplierPhone);
  const message = orderMessage({
    company: company?.name ?? "",
    contact: po.supplierContact,
    poCode: po.poCode,
    needBy: po.expectedDelivery ? stayDay(po.expectedDelivery) : null,
    lines: po.lines.map((l) => ({ description: l.description, quantity: l.quantityOrdered, unit: l.unit })),
  });
  const over = po.paidMinor !== null && po.totalMinor !== null ? po.paidMinor - po.totalMinor : 0n;
  const payable = po.paidMinor === null && !["draft", "cancelled"].includes(po.status) && po.lines.length > 0;
  const arrivedLines = po.lines.filter((l) => l.quantityReceived >= l.quantityOrdered).length;

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: "/dashboard/procurement/orders", label: "Orders" }}
        title={po.supplierName ?? "No supplier yet"}
        lead={`Order ${po.poCode}, ${state.label.toLowerCase()}`}
        actions={
          <>
            {phone && canWrite && po.lines.length > 0 && !needsYes && ["draft", "sent"].includes(po.status) && (
              <a className="btn btn-secondary" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
                Write on WhatsApp
              </a>
            )}
            <OrderActions id={po.id} status={po.status} canApprove={canApprove} canWrite={canWrite} needsYes={needsYes} total={(po.totalMinor ?? 0n).toString()} />
          </>
        }
      />
      <DbStatusNotice />

      <FigureStrip
        lead={{
          label: "Order total",
          value: po.totalMinor ? sumByCurrency([{ minor: po.totalMinor, currency: po.currency }]) : "No sum yet",
          share: po.lines.length > 0 && po.status !== "draft" ? arrivedLines / po.lines.length : undefined,
          sub: po.lines.length > 0 && po.status === "draft" ? `${po.lines.length} ${po.lines.length === 1 ? "item" : "items"}` : po.lines.length > 0 ? `${arrivedLines} of ${po.lines.length} items arrived in full` : "No items yet",
        }}
        rest={[
          {
            label: "Delivery",
            value: po.receivedAt ? stayDay(baliDate(new Date(po.receivedAt))) : po.expectedDelivery ? stayDay(po.expectedDelivery) : "No date",
            sub: po.receivedAt ? "arrived" : late ? "late" : po.expectedDelivery ? "expected" : "ask the supplier",
            tone: late ? "danger" : undefined,
          },
          { label: "For", value: po.villaCode ?? po.projectName ?? "All villas", sub: po.pays ? `paid by: ${PAYS[po.pays].label.toLowerCase()}` : "who pays is chosen at payment" },
        ]}
      />

      {needsYes && (
        <p className="buy-alert">
          {unpriced
            ? "Enter the price of every item. Without it nobody can say if the sum is within the limit."
            : po.approvedMinor !== null
              ? `Approved for ${purchaseSum(po.approvedMinor, po.currency)}, but the order is now ${purchaseSum(po.totalMinor, po.currency)}. It needs a new yes.`
              : `Above the limit of ${formatMoneyMinor(limit!.amountMinor, limit!.currency)}. It can go to the supplier after somebody says yes.`}
        </p>
      )}

      {po.status === "cancelled" ? (
        <WorkCard title="Cancelled">
          <p className="case-none">Nothing more will arrive on this order.</p>
        </WorkCard>
      ) : (
        <Trail steps={po.trail} />
      )}

      <WorkCard
        title="Items"
        count={po.lines.length > 0 ? po.lines.length : undefined}
        aside={canWrite && lineEditable && <PurchaseOrderLineAddButton purchaseOrderId={po.id} items={itemOptions} currency={po.currency ?? "IDR"} />}
      >
        {po.lines.length === 0 ? (
          <p className="case-none">Add what you are buying: the item, how much and the price.</p>
        ) : (
          <ul className="stays lines">
            {po.lines.map((l) => (
              <li key={l.id}>
                <div className="who">
                  <b>{l.description}</b>
                  <small>{[!(canWrite && lineEditable) && (l.unitCostMinor !== null && l.currency ? `${formatMoneyMinor(l.unitCostMinor, l.currency)} per ${l.unit}` : "no price yet"), forVillas(l.split)].filter(Boolean).join(" · ")}</small>
                </div>
                {po.status !== "draft" && <div className="when">
                  <b>
                    {l.quantityReceived.toLocaleString("en-GB")} of {l.quantityOrdered.toLocaleString("en-GB")} {l.unit}
                  </b>
                  <small>arrived</small>
                </div>}
                {canWrite && lineEditable && (
                  <LineEditor key={`${l.quantityOrdered}:${l.unitCostMinor}`} kind="order" lineId={l.id} name={l.description} unit={l.unit} quantity={l.quantityOrdered} priceMinor={l.unitCostMinor?.toString() ?? null} currency={l.currency ?? po.currency ?? "IDR"} />
                )}
                {canWrite && ["sent", "confirmed", "partially_received"].includes(po.status) && l.quantityReceived < l.quantityOrdered && (
                  <ReceiveLineForm
                    poId={po.id}
                    lineId={l.id}
                    outstanding={l.quantityOrdered - l.quantityReceived}
                    unit={l.unit}
                    locations={locations.map((loc) => ({ id: loc.id, label: loc.name }))}
                    toVillas={l.split.length > 0 || po.villaCode !== null}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </WorkCard>

      {po.paidMinor !== null ? (
        <WorkCard
          title="Paid"
          note={[po.paidOn && stayDay(po.paidOn), po.payMethod && METHOD[po.payMethod], po.trail.find((t) => t.step === "paid")?.who, po.receiptName ? null : "no receipt yet"].filter(Boolean).join(", ")}
          aside={<PaidActions orderId={po.id} receipt={po.receiptName} canUndo={canApprove} canWrite={canWrite} />}
        >
          <div className="paid">
            <div>
              <b>{purchaseSum(po.paidMinor, po.currency)}</b>
              <small data-over={over > 0n || undefined}>{over === 0n ? "exactly what was ordered" : `${formatMoneyMinor(over < 0n ? -over : over, po.currency ?? "IDR")} ${over > 0n ? "more" : "less"} than ordered`}</small>
              {po.pays && <span>{PAYS[po.pays].label}</span>}
            </div>
            {po.costs.length === 0 ? (
              <p className="case-none">{po.pays === "store" ? "Nobody is billed yet. The owner pays when a thing is used in their villa." : "No cost is recorded."}</p>
            ) : (
              <ul>
                {po.costs.map((c, i) => (
                  <li key={i}>
                    <b>{c.villaCode ?? po.projectName ?? "Company"}</b>
                    <span>{c.description.replace(`${po.poCode}: `, "")}</span>
                    <strong>{formatMoneyMinor(c.amountMinor, c.currency)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </WorkCard>
      ) : (
        payable &&
        canWrite && (
          <WorkCard
            title="Payment"
            aside={
              <PayOrder orderId={po.id} totalMinor={po.totalMinor?.toString() ?? null} currency={po.currency ?? "IDR"} today={today} pays={po.pays} projectId={po.projectId} projects={projects.map((p) => ({ id: p.id, label: p.name }))} villas={po.villaCode !== null || po.lines.every((l) => l.split.length > 0)} />
            }
          >
            <p className="case-text">{po.supplierTerms ? `The supplier's terms: ${po.supplierTerms}.` : "Not paid yet."} Write down the sum, add a photo of the receipt and say who bears the cost.</p>
          </WorkCard>
        )
      )}

      {po.notes && (
        <WorkCard title="Notes">
          <p className="case-text">{po.notes}</p>
        </WorkCard>
      )}
    </div>
  );
}
