import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { PurchaseRequestAddButton } from "@/components/procurement/request-add-button";
import { RequestRow } from "@/components/procurement/purchase-rows";
import { listSuppliers } from "@/features/inventory/services";
import { listPurchaseRequests } from "@/features/procurement/services";
import { listProjects } from "@/features/projects/services";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Purchase requests" };
export const dynamic = "force-dynamic";

const FILTERS = [
  { value: "", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "submitted", label: "Need a yes" },
  { value: "approved", label: "Approved" },
  { value: "ordered", label: "Ordered" },
  { value: "rejected", label: "Declined" },
  { value: "cancelled", label: "Cancelled" },
];

export default async function PurchaseRequestsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status = "" } = await searchParams;
  const [all, suppliers, projects, villas] = await Promise.all([listPurchaseRequests(), listSuppliers(), listProjects(), listVillas()]);
  const supplierOpts = suppliers.map((s) => ({ id: s.id, label: s.name }));
  const projectOpts = projects.map((p) => ({ id: p.id, label: p.name }));
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode}, ${v.projectName}` }));

  const today = baliDate();
  const rows = status ? all.filter((r) => r.status === status) : all;
  // A filter that would open an empty list is not offered.
  const filters = FILTERS.filter((f) => !f.value || f.value === status || all.some((r) => r.status === f.value));
  const add = <PurchaseRequestAddButton suppliers={supplierOpts} projects={projectOpts} villas={villaOpts} />;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/procurement", label: "Purchases" }}
        title="Requests"
        lead="What the team asked to buy. An approved request becomes an order."
        actions={all.length > 0 && add}
      />
      <DbStatusNotice />
      {all.length === 0 ? (
        <WorkEmpty title="No requests yet" actions={add}>
          Say what is needed and why. A manager says yes, and it turns into an order.
        </WorkEmpty>
      ) : (
        <WorkCard
          title={FILTERS.find((f) => f.value === status)?.label ?? "All"}
          count={rows.length}
          aside={
            <nav className="work-seg" aria-label="Show">
              {filters.map((f) => (
                <Link key={f.value} href={f.value ? `/dashboard/procurement/requests?status=${f.value}` : "/dashboard/procurement/requests"} aria-current={f.value === status ? "page" : undefined}>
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
                <RequestRow key={r.id} request={r} today={today} />
              ))}
            </ul>
          )}
        </WorkCard>
      )}
    </div>
  );
}
