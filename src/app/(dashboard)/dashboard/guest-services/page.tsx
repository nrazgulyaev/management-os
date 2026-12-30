import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { OrderRows } from "@/components/guest-services/order-rows";
import { ServiceMenu } from "@/components/guest-services/service-menu";
import { ASKING, sumsSaid } from "@/features/guest-services/service-words";
import { getOrderStats, listAllCatalogServices, listGuestServiceOrders } from "@/features/guest-services/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Guest services" };
export const dynamic = "force-dynamic";

export default async function GuestServicesHub() {
  const [stats, services, open, villas] = await Promise.all([
    getOrderStats(),
    listAllCatalogServices({ status: "active", limit: 200 }),
    listGuestServiceOrders({ status: ["requested", "reviewing", "confirmed", "scheduled"], limit: 60 }),
    listVillas(),
  ]);
  const names = new Map(villas.map((v) => [v.id, v.name]));
  const photos = await getVillaHeroUrls([...new Set(open.flatMap((o) => (o.villaId ? [o.villaId] : [])))]).catch((): Record<string, string> => ({}));
  const asking = open.filter((o) => ASKING.includes(o.status));
  const coming = open.filter((o) => !ASKING.includes(o.status)).sort((a, b) => (a.requestedDate ?? "9").localeCompare(b.requestedDate ?? "9"));
  const toMenu = (
    <Link href="/dashboard/guest-services/catalog" className="btn btn-primary">
      Open the menu
    </Link>
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/guest-stays", label: "Guest stays" }}
        title="Guest services"
        lead="What guests can order during a stay, and what they have ordered."
        actions={services.length > 0 && toMenu}
      />
      {services.length === 0 && stats.total === 0 ? (
        <WorkEmpty photo="villa-pool" title="The menu is empty" actions={toMenu}>
          Add a transfer, a massage or a breakfast. Guests order from their stay page, and the order appears here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Waiting for an answer", value: asking.length, sub: asking.length > 0 ? "Confirm or decline" : "Every guest has an answer" }}
            rest={[
              { label: "Coming up", value: coming.length, sub: "Confirmed or planned" },
              { label: "Done", value: stats.fulfilled, sub: `${stats.cancelled} cancelled or declined` },
              {
                label: "Income",
                value: sumsSaid(stats.bridged),
                sub: stats.pendingFinanceBridge > 0 ? `${stats.pendingFinanceBridge} done, not in income yet` : "From orders that are done",
                tone: stats.pendingFinanceBridge > 0 ? "warn" : undefined,
              },
            ]}
          />
          <WorkCard title="Orders" count={open.length} aside={<Link href="/dashboard/guest-services/orders">All orders</Link>}>
            {open.length === 0 && <p className="case-none">No open orders. A new one appears here the moment a guest sends it.</p>}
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
          </WorkCard>
          {services.length > 0 && (
            <WorkCard title="On the menu" count={services.length} aside={<Link href="/dashboard/guest-services/catalog">Change the menu</Link>}>
              <ServiceMenu services={services} />
            </WorkCard>
          )}
        </>
      )}
      <WorkLinks
        label="More about services"
        links={[
          { href: "/dashboard/guest-services/orders", label: "All orders" },
          { href: "/dashboard/service-fulfilment", label: "Who does the work" },
          { href: "/dashboard/guest-services/finance-bridge", label: "Income from services" },
          { href: "/dashboard/guest-services/categories", label: "Groups of the menu" },
        ]}
      />
    </div>
  );
}
