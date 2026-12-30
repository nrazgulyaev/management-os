import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { PurchaseOrderAddButton } from "@/components/procurement/order-add-button";
import { OrderRow, orderLate, orderOpen, RequestRow, requestOpen, sumByCurrency } from "@/components/procurement/purchase-rows";
import { LimitButton } from "@/components/procurement/purchase-client";
import { PurchaseRequestAddButton } from "@/components/procurement/request-add-button";
import { listSuppliers } from "@/features/inventory/services";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getPurchaseLimit } from "@/features/procurement/limit";
import { orderNeedsYes } from "@/features/procurement/purchase-pure";
import { listPurchaseOrders, listPurchaseRequests } from "@/features/procurement/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Purchases" };
export const dynamic = "force-dynamic";

export default async function ProcurementHomePage() {
  const [requests, orders, suppliers, projects, villas, limit, ctx] = await Promise.all([
    listPurchaseRequests(),
    listPurchaseOrders(),
    listSuppliers(),
    listProjects(),
    listVillas(),
    requireOrgId().then(getPurchaseLimit),
    getCurrentUserContext(),
  ]);
  const supplierOpts = suppliers.map((s) => ({ id: s.id, label: s.name }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }));

  const today = baliDate();
  const needsYes = (o: (typeof orders)[number]) => o.status === "draft" && o.lineCount > 0 && orderNeedsYes(limit, o);
  const waiting = requests.filter((r) => r.status === "submitted").length + orders.filter(needsYes).length;
  const toPay = orders.filter((o) => o.status === "received" && o.paidMinor === null);
  const noReceipt = orders.filter((o) => o.paidMinor !== null && !o.hasReceipt);
  const canLimit = hasPermission(ctx, "procurement.approve") && (ctx.isSuperAdmin || ctx.isOrgAdmin || ctx.roles.includes("director") || ctx.roles.includes("finance_manager"));
  const approved = requests.filter((r) => r.status === "approved").length;
  const openRequests = requests.filter((r) => requestOpen(r.status));
  const openOrders = orders.filter((o) => orderOpen(o.status));
  const late = openOrders.filter((o) => orderLate(o, today)).length;
  const month = today.slice(0, 7);
  const thisMonth = orders.filter((o) => o.status !== "cancelled" && baliDate(new Date(o.createdAt)).startsWith(month));

  const actions = (
    <>
      <PurchaseRequestAddButton suppliers={supplierOpts} projects={projectOpts} villas={villaOpts} />
      <PurchaseOrderAddButton suppliers={supplierOpts} projects={projectOpts} villas={villaOpts} />
    </>
  );

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/inventory", label: "Stock" }} title="Purchases" lead="Someone asks, a manager says yes, the supplier delivers." actions={actions} />
      <DbStatusNotice />
      <div className="buy-limit">
        <p>{limit ? <>Up to <b>{formatMoneyMinor(limit.amountMinor, limit.currency)}</b> the manager buys without asking. Above it somebody else has to say yes.</> : "There is no limit yet, so every request waits for a yes."}</p>
        {canLimit && <LimitButton amountMinor={limit?.amountMinor.toString() ?? null} currency={limit?.currency ?? "IDR"} />}
      </div>

      {requests.length === 0 && orders.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nothing bought yet" actions={<Link className="btn btn-accent" href="/dashboard/inventory/equipment">Villa equipment</Link>}>
          To equip the villas, open Villa equipment: it counts what is missing and writes the request for you. An approved request becomes an order, and the goods go to the villas when they arrive.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Ordered this month",
              value: sumByCurrency(thisMonth.map((o) => ({ minor: o.paidMinor ?? o.totalMinor, currency: o.currency }))),
              sub: `${thisMonth.length} ${thisMonth.length === 1 ? "order" : "orders"}`,
            }}
            rest={[
              { label: "Waiting for delivery", value: openOrders.filter((o) => o.status !== "draft").length, sub: late > 0 ? `${late} late` : "none late", tone: late > 0 ? "danger" : undefined },
              { label: "Need a yes", value: waiting, sub: waiting > 0 ? "decide below" : "nothing to decide", tone: waiting > 0 ? "danger" : undefined },
              { label: "Ready to order", value: approved, sub: "approved requests" },
              { label: "To pay", value: toPay.length, sub: noReceipt.length > 0 ? `${noReceipt.length} paid without a receipt` : "arrived, not paid" },
            ]}
          />
          {toPay.length > 0 && (
            <WorkCard title="To pay" count={toPay.length}>
              <ul className="stays buys">{toPay.slice(0, 8).map((o) => <OrderRow key={o.id} order={o} today={today} />)}</ul>
            </WorkCard>
          )}
          {noReceipt.length > 0 && (
            <WorkCard title="Paid without a receipt" count={noReceipt.length}>
              <ul className="stays buys">{noReceipt.slice(0, 8).map((o) => <OrderRow key={o.id} order={o} today={today} />)}</ul>
            </WorkCard>
          )}
          <WorkCard title="Requests" count={openRequests.length} aside={<Link href="/dashboard/procurement/requests" className="btn btn-ghost btn-sm">All requests</Link>}>
            {openRequests.length === 0 ? (
              <p className="case-none">No open requests.</p>
            ) : (
              <ul className="stays buys">
                {openRequests.slice(0, 8).map((r) => (
                  <RequestRow key={r.id} request={r} today={today} />
                ))}
              </ul>
            )}
          </WorkCard>
          <WorkCard id="orders" title="Open orders" count={openOrders.length} aside={<Link href="/dashboard/procurement/orders" className="btn btn-ghost btn-sm">All orders</Link>}>
            {openOrders.length === 0 ? (
              <p className="case-none">No open orders.</p>
            ) : (
              <ul className="stays buys">
                {openOrders.slice(0, 8).map((o) => (
                  <OrderRow key={o.id} order={o} today={today} needsYes={needsYes(o)} />
                ))}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
