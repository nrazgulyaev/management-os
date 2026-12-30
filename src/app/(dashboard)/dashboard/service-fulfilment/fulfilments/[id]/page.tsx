import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { BridgeFulfilmentButton, IssueVendorTokenButton, ReverseBridgeButton } from "@/components/service-fulfilment/buttons";
import { JobControls } from "@/components/service-fulfilment/job-controls";
import { RatingList } from "@/components/service-fulfilment/rating-list";
import { requireOrgId } from "@/features/auth/require-org";
import { listAppUsers } from "@/features/auth/users-service";
import { kindSaid } from "@/features/guest-services/service-words";
import { getOrderById } from "@/features/guest-services/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { JOB_STEPS, accountsSaid, baliField, billSaid, fulfilmentSaid, guestSees, jobEventSaid, jobStep, supplierKind } from "@/features/service-fulfilment/fulfilment-words";
import { getGuestServiceFulfilmentById, listServiceVendors } from "@/features/service-fulfilment/services";
import { guestFacingFulfilmentStatus, isTerminalFulfilmentStatus, type FulfilmentStatus } from "@/features/service-fulfilment/status-pure";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Service job" };
export const dynamic = "force-dynamic";

export default async function FulfilmentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const detail = await getGuestServiceFulfilmentById(id, await requireOrgId());
  if (!detail) notFound();
  const { fulfilment: f, order, service, vendor, villa, events, invoices, ratings, financeLink } = detail;
  const [suppliers, users, orderNow, photos] = await Promise.all([
    listServiceVendors({ status: "active", limit: 200 }),
    listAppUsers(),
    getOrderById(f.orderId),
    getVillaHeroUrls(villa ? [villa.id] : []).catch((): Record<string, string> => ({})),
  ]);
  const status = f.status as FulfilmentStatus;
  const state = fulfilmentSaid(status);
  const closed = isTerminalFulfilmentStatus(status) && status !== "completed";
  const at = jobStep(status);
  const photo = villa ? photos[villa.id] : undefined;
  const helper = users.find((u) => u.id === f.assignedToAppUserId);
  const does = vendor?.displayName ?? helper?.fullName;
  const wanted = order?.requestedDate ? `${stayDay(order.requestedDate)}${order.requestedTime ? `, ${order.requestedTime}` : ""}` : "Any day";
  const sum = (n: bigint | null) => (n === null ? "Not known" : formatMoneyMinor(n, f.currency));
  const income = accountsSaid(financeLink?.status);
  const inAccounts = financeLink?.status === "bridged";
  const facts = [
    detail.selectedOptionLabel && { k: "Choice", v: detail.selectedOptionLabel },
    order?.guestCount && { k: "People", v: order.guestCount },
    order && order.quantity > 1 && { k: "How many", v: order.quantity },
    { k: "Kind", v: kindSaid(service?.serviceType ?? null) },
    { k: "Wanted", v: wanted },
  ].filter((x) => typeof x === "object" && x !== null);
  // The day and time of the order are the first suggestion for the plan.
  const asked = order?.requestedDate ? `${order.requestedDate}T${/^\d{2}:\d{2}/.test(order.requestedTime ?? "") ? order.requestedTime?.slice(0, 5) : "10:00"}` : "";

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/service-fulfilment/fulfilments">Jobs</Link>
        <span>{f.fulfilmentCode}</span>
      </nav>
      <section className="case">
        <div className="shot" style={photo ? { backgroundImage: `url(${JSON.stringify(photo)})` } : undefined}>
          <p className="glass">
            <b>{villa?.unitCode ?? "No villa"}</b>
            {orderNow?.guestDisplay ?? "Guest"}
          </p>
        </div>
        <div className="body">
          <div className="top">
            <div>
              <h1>{service?.name ?? "Service"}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
                <span>{does ? `${does} does it` : "Nobody is chosen yet"}</span>
              </p>
            </div>
            <div className="sum">
              <b data-none={f.guestPriceMinor === null || undefined}>{sum(f.guestPriceMinor)}</b>
              <span>The guest pays</span>
            </div>
          </div>
          <div className="span">
            <div>
              <small>Ordered</small>
              <b>{stayDay(baliDate(order?.createdAt ?? f.createdAt))}</b>
            </div>
            <div className="run">
              <i aria-hidden>
                {JOB_STEPS.map((s, i) => (
                  <u key={s} data-on={(!closed && i <= at) || undefined} />
                ))}
              </i>
              {closed ? state.label : `Step ${at + 1} of ${JOB_STEPS.length}: ${JOB_STEPS[at].toLowerCase()}`}
            </div>
            <div>
              <small>{f.completedAt ? "Done" : f.scheduledFor ? "Planned" : "Wanted"}</small>
              <b>{f.completedAt ? stayMoment(f.completedAt) : f.scheduledFor ? stayMoment(f.scheduledFor) : wanted}</b>
            </div>
          </div>
          <JobControls
            job={{
              id: f.id,
              status,
              currency: f.currency,
              planned: baliField(f.scheduledFor) || asked,
              arrives: baliField(f.etaAt),
              guestPriceMinor: f.guestPriceMinor,
              internalCostMinor: f.internalCostMinor,
              vendorQuoteMinor: f.vendorQuoteMinor,
              vendorId: f.vendorId,
              assignedTo: f.assignedToAppUserId,
              guestAsked: f.requiresGuestConfirmation,
              hasGuestPage: Boolean(order?.guestStayTokenId),
              sumsOpen: !inAccounts,
            }}
            suppliers={suppliers.map((v) => ({ id: v.id, name: v.serviceArea ? `${v.displayName}, ${v.serviceArea}` : v.displayName, currency: v.defaultCurrency }))}
            team={users.map((u) => ({ id: u.id, name: u.fullName || u.email }))}
          />
        </div>
      </section>

      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="What the guest wants" aside={order && <Link href={`/dashboard/guest-services/orders/${order.id}`}>Open the order</Link>}>
            <p className={order?.guestNote ? "case-text" : "case-none"}>{order?.guestNote ?? "The guest left no message."}</p>
            <dl className="case-facts">
              {facts.map((x) => (
                <div key={x.k}>
                  <dt>{x.k}</dt>
                  <dd>{x.v}</dd>
                </div>
              ))}
            </dl>
            {f.cancellationReason && f.cancellationReason !== "vendor_declined" && <p className="sheet-note">Why it stopped: {f.cancellationReason}</p>}
            {f.vendorNotes && <p className="sheet-note">From the supplier: {f.vendorNotes}</p>}
            {f.internalNotes && <p className="sheet-note">For the team: {f.internalNotes}</p>}
          </WorkCard>
          {invoices.length > 0 && (
            <WorkCard title="Bills" count={invoices.length} aside={<Link href="/dashboard/service-fulfilment/invoices">Check and pay</Link>}>
              <ol className="money-lines">
                {invoices.map((b) => (
                  <li key={b.id}>
                    <div>
                      <b>{b.invoiceNumber ? `Bill ${b.invoiceNumber}` : "Bill"}</b>
                      <small>
                        <StateDot tone={billSaid(b.invoiceStatus).tone}>
                          {billSaid(b.invoiceStatus).label}
                          {b.dueDate && b.invoiceStatus !== "paid" ? `, pay by ${stayDay(b.dueDate)}` : ""}
                        </StateDot>
                      </small>
                    </div>
                    <span>{formatMoneyMinor(b.amountMinor, b.currency)}</span>
                  </li>
                ))}
              </ol>
            </WorkCard>
          )}
          {ratings.length > 0 && (
            <WorkCard title="What the guest said">
              <RatingList rows={ratings.map((rating) => ({ rating, vendorName: vendor?.displayName ?? null, serviceName: null }))} acts />
            </WorkCard>
          )}
          <WorkCard title="History" count={events.length}>
            <ol className="money-lines">
              {events.map((e) => (
                <li key={e.id} data-muted>
                  <div>
                    <b>{jobEventSaid(e)}</b>
                    {e.description && <small>{e.description}</small>}
                  </div>
                  <span>{stayMoment(e.createdAt)}</span>
                </li>
              ))}
            </ol>
          </WorkCard>
        </main>

        <aside className="case-side">
          <section>
            <h2>Supplier</h2>
            {vendor ? (
              <>
                <b>
                  <Link href={`/dashboard/service-fulfilment/vendors/${vendor.id}`}>{vendor.displayName}</Link>
                </b>
                <p>{[supplierKind(vendor.vendorType), vendor.contactName].filter(Boolean).join(", ")}</p>
                {(vendor.contactPhone || vendor.contactEmail) && (
                  <div className="ways">
                    {vendor.contactPhone && <a href={`tel:${vendor.contactPhone.replace(/[^\d+]/g, "")}`}>Call</a>}
                    {vendor.contactEmail && <a href={`mailto:${vendor.contactEmail}`}>Email</a>}
                  </div>
                )}
                {!isTerminalFulfilmentStatus(status) && (
                  <IssueVendorTokenButton fulfilmentId={f.id} phone={vendor.contactPhone} text={`${service?.name ?? "Service"}, ${villa?.unitCode ?? ""}, ${wanted}. Please open and answer:`} />
                )}
              </>
            ) : (
              <b>{helper ? "Not needed" : "Not chosen yet"}</b>
            )}
          </section>
          <section>
            <h2>Our part</h2>
            <b>{sum(f.marginMinor)}</b>
            <p>
              {f.internalCostMinor !== null
                ? `It costs us ${sum(f.internalCostMinor)}`
                : f.vendorQuoteMinor !== null
                  ? `The supplier asks ${sum(f.vendorQuoteMinor)}`
                  : "The cost is added when the job is done"}
            </p>
          </section>
          {status === "completed" && (
            <section>
              <h2>Accounts</h2>
              <b>{income.label}</b>
              {financeLink?.status === "skipped_locked_period" && <p>The month of the service is closed. Open it, then add the sums.</p>}
              {inAccounts && financeLink.amountRevenueMinor === 0n && <p>Only our cost is added: the order has added the price.</p>}
              <div className="set-go">{inAccounts ? <ReverseBridgeButton fulfilmentId={f.id} /> : <BridgeFulfilmentButton fulfilmentId={f.id} />}</div>
            </section>
          )}
          <section>
            <h2>The guest sees</h2>
            <b>{guestSees(guestFacingFulfilmentStatus(status).label)}</b>
            <p>
              {[f.scheduledFor && `Planned ${stayMoment(f.scheduledFor)}`, f.etaAt && `arrives ${stayMoment(f.etaAt)}`].filter(Boolean).join(", ") || "No time yet"}. The supplier and our cost stay hidden.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
