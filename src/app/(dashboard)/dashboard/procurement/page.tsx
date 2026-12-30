import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { PurchaseOrderAddButton } from "@/components/procurement/order-add-button";
import { OrderRow, orderLate, orderOpen, RequestRow, requestOpen, sumByCurrency } from "@/components/procurement/purchase-rows";
import { PurchaseRequestAddButton } from "@/components/procurement/request-add-button";
import { listSuppliers } from "@/features/inventory/services";
import { listPurchaseOrders, listPurchaseRequests } from "@/features/procurement/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Purchases" };
export const dynamic = "force-dynamic";

export default async function ProcurementHomePage() {
  const [requests, orders, suppliers, projects, villas] = await Promise.all([
    listPurchaseRequests(),
    listPurchaseOrders(),
    listSuppliers(),
    listProjects(),
    listVillas(),
  ]);
  const supplierOpts = suppliers.map((s) => ({ id: s.id, label: s.name }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }));

  const today = baliDate();
  const waiting = requests.filter((r) => r.status === "submitted").length;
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

      {requests.length === 0 && orders.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="Nothing bought yet">
          Staff ask for what is missing with a request. An approved request becomes an order in one step, and the goods go to stock when they arrive.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{
              label: "Ordered this month",
              value: sumByCurrency(thisMonth.map((o) => ({ minor: o.totalMinor, currency: o.currency }))),
              sub: `${thisMonth.length} ${thisMonth.length === 1 ? "order" : "orders"}`,
            }}
            rest={[
              { label: "Waiting for delivery", value: openOrders.length, sub: late > 0 ? `${late} late` : "none late", tone: late > 0 ? "danger" : undefined },
              { label: "Need a yes", value: waiting, sub: waiting > 0 ? "decide below" : "nothing to decide", tone: waiting > 0 ? "danger" : undefined },
              { label: "Ready to order", value: approved, sub: "approved requests" },
            ]}
          />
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
          <WorkCard id="orders" title="Orders on the way" count={openOrders.length} aside={<Link href="/dashboard/procurement/orders" className="btn btn-ghost btn-sm">All orders</Link>}>
            {openOrders.length === 0 ? (
              <p className="case-none">Nothing is on the way.</p>
            ) : (
              <ul className="stays buys">
                {openOrders.slice(0, 8).map((o) => (
                  <OrderRow key={o.id} order={o} today={today} />
                ))}
              </ul>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
