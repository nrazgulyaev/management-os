import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { BridgeOrderForm } from "@/components/guest-services/order-controls";
import { OrderRows } from "@/components/guest-services/order-rows";
import { sumsSaid } from "@/features/guest-services/service-words";
import { getOrderStats, listGuestServiceOrders } from "@/features/guest-services/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Income from services" };
export const dynamic = "force-dynamic";

export default async function FinanceBridgePage() {
  const [stats, done, villas] = await Promise.all([getOrderStats(), listGuestServiceOrders({ status: "fulfilled", limit: 200 }), listVillas()]);
  const names = new Map(villas.map((v) => [v.id, v.name]));
  const photos = await getVillaHeroUrls([...new Set(done.flatMap((o) => (o.villaId ? [o.villaId] : [])))]).catch((): Record<string, string> => ({}));
  const waiting = done.filter((o) => o.financeBridgeStatus === "pending" || o.financeBridgeStatus === "failed");
  const closed = done.filter((o) => o.financeBridgeStatus === "skipped_locked_period");
  const posted = done.filter((o) => o.financeBridgeStatus === "bridged");
  const free = done.filter((o) => o.financeBridgeStatus === "skipped_no_charge");
  const groups = [
    { title: "Not in income yet", rows: waiting, act: true },
    { title: "The month is closed", rows: closed, act: true },
  ].filter((g) => g.rows.length > 0);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/guest-services", label: "Guest services" }}
        title="Income from services"
        lead="An order that is done goes into the income by itself. Here you see the ones that did not."
      />
      {done.length === 0 ? (
        <WorkEmpty
          photo="villa-hillside"
          title="No orders are done yet"
          actions={
            <Link href="/dashboard/guest-services/orders" className="btn btn-primary">
              Open the orders
            </Link>
          }
        >
          When an order is done, its price is added to the income of the villa and shows up here.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "In income", value: sumsSaid(stats.bridged), sub: `${posted.length} ${posted.length === 1 ? "order" : "orders"}` }}
            rest={[
              { label: "Not in income yet", value: waiting.length, sub: waiting.length > 0 ? "Add them with one press" : "Nothing is left out", tone: waiting.length > 0 ? "warn" : undefined },
              { label: "Month closed", value: closed.length, sub: "Open the month first" },
              { label: "Free", value: free.length, sub: "Nothing to add" },
            ]}
          />
          <WorkCard title="Done orders" count={done.length} aside={closed.length > 0 && <Link href="/dashboard/finance/periods">Months</Link>}>
            {groups.map((g) => (
              <section key={g.title} className="work-group">
                <h3>
                  {g.title} <span>{g.rows.length}</span>
                </h3>
                <OrderRows income orders={g.rows} photos={photos} names={names} action={(o) => <BridgeOrderForm orderId={o.id} />} />
              </section>
            ))}
            {posted.length + free.length > 0 && (
              <details className="work-group" open={groups.length === 0}>
                <summary>
                  Settled <span>{posted.length + free.length}</span>
                </summary>
                <OrderRows income orders={[...posted, ...free]} photos={photos} names={names} />
              </details>
            )}
          </WorkCard>
        </>
      )}
    </div>
  );
}
