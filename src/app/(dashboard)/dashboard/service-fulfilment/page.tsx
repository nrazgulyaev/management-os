import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { JobRows } from "@/components/service-fulfilment/job-rows";
import { SupplierRows } from "@/components/service-fulfilment/supplier-rows";
import { VendorAddButton } from "@/components/service-fulfilment/vendor-add-button";
import { sumsSaid } from "@/features/guest-services/service-words";
import { AGREEING, COMING, TO_GIVE } from "@/features/service-fulfilment/fulfilment-words";
import { loadJobPictures } from "@/features/service-fulfilment/job-pictures";
import { getFulfilmentMetrics, listGuestServiceFulfilments, listServiceVendors } from "@/features/service-fulfilment/services";

export const metadata = { title: "Service fulfilment" };
export const dynamic = "force-dynamic";

export default async function ServiceFulfilmentHub() {
  const [m, suppliers, all] = await Promise.all([getFulfilmentMetrics(), listServiceVendors({ status: "active" }), listGuestServiceFulfilments({ limit: 200 })]);
  const open = all.filter((j) => [...TO_GIVE, ...AGREEING, ...COMING].includes(j.fulfilment.status));
  const pictures = await loadJobPictures(open);
  const groups = [
    { title: "To give out", rows: open.filter((j) => TO_GIVE.includes(j.fulfilment.status)) },
    { title: "Waiting for the supplier", rows: open.filter((j) => AGREEING.includes(j.fulfilment.status)) },
    {
      title: "Coming up",
      rows: open.filter((j) => COMING.includes(j.fulfilment.status)).sort((a, b) => (a.fulfilment.scheduledFor?.getTime() ?? Infinity) - (b.fulfilment.scheduledFor?.getTime() ?? Infinity)),
    },
  ].filter((g) => g.rows.length > 0);
  const toGive = m.newCount + m.triageCount;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/guest-services", label: "Guest services" }}
        title="Who does the work"
        lead="Services guests have ordered: who does them, when, and what they cost us."
        actions={<VendorAddButton />}
      />
      {all.length === 0 && suppliers.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No suppliers and no jobs yet"
          actions={
            <Link href="/dashboard/guest-services/orders" className="btn btn-secondary">
              Open the orders
            </Link>
          }
        >
          Add the drivers, chefs and laundries you work with. Then make a job from a guest&apos;s order and give it to one of them.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "To give out", value: toGive, sub: toGive > 0 ? "Choose who does them" : "Every job has somebody" }}
            rest={[
              { label: "Waiting for the supplier", value: m.awaitingVendorCount, sub: "No answer yet", tone: m.awaitingVendorCount > 0 ? "warn" : undefined },
              { label: "Today", value: m.scheduledTodayCount, sub: "Planned for today" },
              {
                label: "Our part",
                value: sumsSaid(m.margins),
                sub: m.unbridgedCompletedCount > 0 ? `${m.unbridgedCompletedCount} done, not in accounts yet` : "From jobs that are done",
                tone: m.unbridgedCompletedCount > 0 ? "warn" : undefined,
              },
            ]}
          />
          <WorkCard title="Jobs" count={open.length} aside={<Link href="/dashboard/service-fulfilment/fulfilments">All jobs</Link>}>
            {open.length === 0 && <p className="case-none">No open jobs. Make one from a guest&apos;s order when a supplier or a colleague should do it.</p>}
            {groups.map((g) => (
              <section key={g.title} className="work-group">
                <h3>
                  {g.title} <span>{g.rows.length}</span>
                </h3>
                <JobRows jobs={g.rows} {...pictures} />
              </section>
            ))}
          </WorkCard>
          {suppliers.length > 0 && (
            <WorkCard title="Suppliers" count={suppliers.length} aside={<Link href="/dashboard/service-fulfilment/vendors">All suppliers</Link>}>
              <SupplierRows suppliers={suppliers.slice(0, 8)} />
            </WorkCard>
          )}
        </>
      )}
      <WorkLinks
        label="More about the work"
        links={[
          { href: "/dashboard/service-fulfilment/invoices", label: "Bills of suppliers" },
          { href: "/dashboard/service-fulfilment/ratings", label: "What guests say" },
          { href: "/dashboard/service-fulfilment/finance-bridge", label: "Sums in the accounts" },
          { href: "/dashboard/guest-services/orders", label: "Orders of guests" },
        ]}
      />
    </div>
  );
}
