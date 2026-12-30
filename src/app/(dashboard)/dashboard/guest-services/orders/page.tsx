import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { OrderRows } from "@/components/guest-services/order-rows";
import { ASKING, OPEN_ORDERS } from "@/features/guest-services/service-words";
import { getOrderStats, listGuestServiceOrders } from "@/features/guest-services/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Service orders" };
export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  // Open orders are read on their own, so a long history never pushes one out of the list.
  const [open, over, stats, villas] = await Promise.all([
    listGuestServiceOrders({ status: OPEN_ORDERS, limit: 500 }),
    listGuestServiceOrders({ status: ["fulfilled", "cancelled", "rejected"], limit: 100 }),
    getOrderStats(),
    listVillas(),
  ]);
  const orders = [...open, ...over];
  const names = new Map(villas.map((v) => [v.id, v.name]));
  const photos = await getVillaHeroUrls([...new Set(orders.flatMap((o) => (o.villaId ? [o.villaId] : [])))]).catch((): Record<string, string> => ({}));
  const today = baliDate();
  const asking = open.filter((o) => ASKING.includes(o.status));
  const coming = open.filter((o) => !ASKING.includes(o.status)).sort((a, b) => (a.requestedDate ?? "9").localeCompare(b.requestedDate ?? "9"));
  const now = open.filter((o) => o.requestedDate === today).length;

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/guest-services", label: "Guest services" }} title="Service orders" lead="From the moment a guest asks to the moment it is done." />
      {orders.length === 0 ? (
        <WorkEmpty
          photo="villa-pool-2"
          title="No orders yet"
          actions={
            <Link href="/dashboard/guest-services/catalog" className="btn btn-primary">
              Open the menu
            </Link>
          }
        >
          Guests order from the services page of their stay. Each order appears here at once.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Waiting for an answer", value: asking.length, sub: asking.length > 0 ? "Confirm or decline" : "Every guest has an answer" }}
            rest={[
              { label: "Coming up", value: coming.length, sub: "Confirmed or planned" },
              { label: "For today", value: now, sub: "Of all open orders", tone: now > 0 ? "warn" : undefined },
              { label: "Done", value: stats.fulfilled, sub: `${stats.cancelled} cancelled or declined` },
            ]}
          />
          <WorkCard title="Orders" count={stats.total}>
            {[
              { title: "Waiting for an answer", rows: asking },
              { title: "Coming up", rows: coming },
            ]
              .filter((g) => g.rows.length > 0)
              .map((g) => (
                <section key={g.title} className="work-group">
                  <h3>
                    {g.title} <span>{g.rows.length}</span>
                  </h3>
                  <OrderRows orders={g.rows} photos={photos} names={names} />
                </section>
              ))}
            {over.length > 0 && (
              <details className="work-group" open={open.length === 0}>
                <summary>
                  Finished <span>{stats.fulfilled + stats.cancelled}</span>
                </summary>
                <OrderRows orders={over} photos={photos} names={names} />
              </details>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
