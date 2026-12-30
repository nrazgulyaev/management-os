import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { AddOrderNoteForm, BridgeOrderForm, OrderTransitionForm } from "@/components/guest-services/order-controls";
import { CreateFulfilmentForOrderButton } from "@/components/service-fulfilment/buttons";
import { listAppUsers } from "@/features/auth/users-service";
import { eventSaid, incomeSaid, kindSaid, orderSaid, orderSum } from "@/features/guest-services/service-words";
import { getOrderById } from "@/features/guest-services/services";
import type { OrderStatus } from "@/features/guest-services/status";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { fulfilmentSaid } from "@/features/service-fulfilment/fulfilment-words";
import { getFulfilmentForGuestOrder } from "@/features/service-fulfilment/services";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Service order" };
export const dynamic = "force-dynamic";

const STEPS = ["requested", "confirmed", "scheduled", "fulfilled"];

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const detail = await getOrderById(id);
  if (!detail) notFound();
  const { order, service, selectedOption, financeLink, events } = detail;
  const [fulfilment, team, photos] = await Promise.all([
    getFulfilmentForGuestOrder(order.id),
    listAppUsers(),
    getVillaHeroUrls(order.villaId ? [order.villaId] : []).catch((): Record<string, string> => ({})),
  ]);
  const state = orderSaid(order.status);
  const income = incomeSaid(order.financeBridgeStatus);
  const photo = order.villaId ? photos[order.villaId] : undefined;
  const stopped = order.status === "cancelled" || order.status === "rejected";
  const at = STEPS.indexOf(order.status === "reviewing" ? "requested" : order.status);
  const facts = [
    selectedOption && { k: "Choice", v: selectedOption.label },
    order.guestCount && { k: "People", v: order.guestCount },
    order.quantity > 1 && { k: "How many", v: order.quantity },
    { k: "Kind", v: kindSaid(service?.serviceType ?? null) },
  ].filter((f) => typeof f === "object" && f !== null);

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/guest-services/orders">Service orders</Link>
        <span>{order.orderCode}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <p className="glass">
            <b>{detail.villaCode ?? "No villa"}</b>
            {detail.guestDisplay}
          </p>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{service?.name ?? "Service"}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
                {(detail.assignedToName || (!stopped && order.status !== "fulfilled")) && <span>{detail.assignedToName ? `${detail.assignedToName} does it` : "Nobody is chosen yet"}</span>}
              </p>
            </div>
            <div className="sum">
              <b data-none={order.guestPriceMinor === 0n || undefined}>{orderSum(order)}</b>
              <span>{service?.pricingModel === "quote_required" && order.guestPriceMinor === 0n ? "Name the price when you confirm" : "The guest pays"}</span>
            </div>
          </div>
          <div className="span">
            <div>
              <small>Ordered</small>
              <b>{stayDay(baliDate(order.createdAt))}</b>
            </div>
            <div className="run">
              <i aria-hidden>
                {STEPS.map((s, i) => (
                  <u key={s} data-on={(!stopped && i <= at) || undefined} />
                ))}
              </i>
              {stopped ? state.label : `Step ${at + 1} of ${STEPS.length}`}
            </div>
            <div>
              <small>Wanted{order.requestedTime ? ` at ${order.requestedTime}` : ""}</small>
              <b>{order.requestedDate ? stayDay(order.requestedDate) : "Any day"}</b>
            </div>
          </div>
          <OrderTransitionForm
            order={{
              id: order.id,
              status: order.status as OrderStatus,
              currency: order.currency,
              pricingModel: service?.pricingModel ?? "fixed",
              guestPriceMinor: order.guestPriceMinor,
              internalCostMinor: order.internalCostMinor,
              assignedTo: order.assignedTo,
            }}
            team={team.map((u) => ({ id: u.id, name: u.fullName }))}
          />
        </div>
      </section>

      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="What the guest wants">
            <p className={order.guestNote ? "case-text" : "case-none"}>{order.guestNote ?? "The guest left no message."}</p>
            <dl className="case-facts">
              {facts.map((f) => (
                <div key={f.k}>
                  <dt>{f.k}</dt>
                  <dd>{f.v}</dd>
                </div>
              ))}
            </dl>
            {order.internalNote && <p className="sheet-note">For the team: {order.internalNote}</p>}
          </WorkCard>
          <WorkCard title="History" count={events.length}>
            <ol className="money-lines">
              {events.map((e) => (
                <li key={e.id} data-muted>
                  <div>
                    <b>{eventSaid(e.eventType)}</b>
                    <small>{[e.actorName ?? (e.actorType === "guest" ? "Guest" : "The system"), e.eventType === "finance_bridged" ? null : e.message].filter(Boolean).join(": ")}</small>
                  </div>
                  <span>{stayMoment(e.createdAt)}</span>
                </li>
              ))}
            </ol>
            <AddOrderNoteForm orderId={order.id} />
          </WorkCard>
        </main>

        <aside className="case-side">
          <section>
            <h2>Our part</h2>
            <b>{order.marginMinor !== null ? formatMoneyMinor(order.marginMinor, order.currency) : "Not known"}</b>
            <p>{order.internalCostMinor !== null ? `It costs us ${formatMoneyMinor(order.internalCostMinor, order.currency)}` : "Add what it costs us when you confirm"}</p>
          </section>
          {order.status === "fulfilled" && (
            <section>
              <h2>Income</h2>
              <b>{income.label}</b>
              {order.financeBridgeStatus === "skipped_locked_period" ? (
                <p>The month of the service is closed. Open it, then add the order.</p>
              ) : (
                financeLink?.reason && order.financeBridgeStatus !== "bridged" && <p>{financeLink.reason}</p>
              )}
              {order.linkedRevenueLineId && (
                <div className="ways">
                  <Link href="/dashboard/finance/revenue">Open the income</Link>
                </div>
              )}
              {!["bridged", "skipped_no_charge"].includes(order.financeBridgeStatus) && (
                <div className="set-go">
                  <BridgeOrderForm orderId={order.id} />
                </div>
              )}
            </section>
          )}
          <section>
            <h2>Supplier</h2>
            {fulfilment ? (
              <>
                <b>{fulfilmentSaid(fulfilment.status).label}</b>
                <div className="ways">
                  <Link href={`/dashboard/service-fulfilment/fulfilments/${fulfilment.id}`}>Open the job</Link>
                </div>
              </>
            ) : stopped || order.status === "fulfilled" ? (
              <b>Not used</b>
            ) : (
              <>
                <b>Not given yet</b>
                <p>Make a job if a supplier or a colleague should do it.</p>
                <div className="set-go">
                  <CreateFulfilmentForOrderButton orderId={order.id} />
                </div>
              </>
            )}
          </section>
          {(order.bookingId || service) && (
            <section>
              <h2>Belongs to</h2>
              <div className="ways">
                {order.bookingId && <Link href={`/dashboard/bookings/${order.bookingId}`}>Booking</Link>}
                {order.villaId && <Link href={`/dashboard/villas/${order.villaId}`}>Villa</Link>}
                {service && <Link href={`/dashboard/guest-services/catalog/${service.id}`}>Menu</Link>}
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
