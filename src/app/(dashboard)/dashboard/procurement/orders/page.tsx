import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { PurchaseOrderAddButton } from "@/components/procurement/order-add-button";
import { OrderRow } from "@/components/procurement/purchase-rows";
import { listSuppliers } from "@/features/inventory/services";
import { listPurchaseOrders } from "@/features/procurement/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Purchase orders" };
export const dynamic = "force-dynamic";

const FILTERS = [
  { value: "", label: "All" },
  { value: "draft", label: "Not sent" },
  { value: "sent", label: "Sent" },
  { value: "confirmed", label: "On the way" },
  { value: "partially_received", label: "Part arrived" },
  { value: "received", label: "Arrived" },
  { value: "cancelled", label: "Cancelled" },
];

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status = "" } = await searchParams;
  const [all, suppliers, projects, villas] = await Promise.all([listPurchaseOrders(), listSuppliers(), listProjects(), listVillas()]);
  const supplierOpts = suppliers.map((s) => ({ id: s.id, label: s.name }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }));

  const today = baliDate();
  const rows = status ? all.filter((r) => r.status === status) : all;
  // A filter that would open an empty list is not offered.
  const filters = FILTERS.filter((f) => !f.value || f.value === status || all.some((r) => r.status === f.value));
  const add = <PurchaseOrderAddButton suppliers={supplierOpts} projects={projectOpts} villas={villaOpts} />;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/procurement", label: "Purchases" }}
        title="Orders"
        lead="What was ordered from suppliers, when it is due and what has arrived."
        actions={all.length > 0 && add}
      />
      <DbStatusNotice />
      {all.length === 0 ? (
        <WorkEmpty title="No orders yet" actions={add}>
          An order comes from an approved request, or you can write one straight away.
        </WorkEmpty>
      ) : (
        <WorkCard
          title={FILTERS.find((f) => f.value === status)?.label ?? "All"}
          count={rows.length}
          aside={
            <nav className="work-seg" aria-label="Show">
              {filters.map((f) => (
                <Link key={f.value} href={f.value ? `/dashboard/procurement/orders?status=${f.value}` : "/dashboard/procurement/orders"} aria-current={f.value === status ? "page" : undefined}>
                  {f.label}
                </Link>
              ))}
            </nav>
          }
        >
          {rows.length === 0 ? (
            <p className="case-none">Nothing here.</p>
          ) : (
            <ul className="stays buys">
              {rows.map((r) => (
                <OrderRow key={r.id} order={r} today={today} />
              ))}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
