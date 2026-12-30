import Link from "next/link";
import { notFound } from "next/navigation";
import { WorkCard } from "@/components/dashboard/work-page";
import { CancelHoldButton } from "@/components/direct-booking/admin-buttons";
import { CoverageStrip } from "@/components/direct-booking/coverage-strip";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDirectBookingDetailByHoldId } from "@/features/direct-booking/direct-booking-detail";
import { moneyState } from "@/features/direct-booking/stay-money-pure";
import { guestsSaid, holdSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";
import { Crumbs, CRUMB, HOME, PriceLines, StayCase } from "../_rows";

export const metadata = { title: "Held dates" };
export const dynamic = "force-dynamic";

const INCOME: Record<string, string> = {
  individual: "Goes to the owner of this villa.",
  pooled: "Goes to the pool and is shared between its owners.",
  hybrid: "Partly to the owner, partly to the pool.",
};

export default async function DirectBookingDetailPage({ params }: { params: Promise<{ holdId: string }> }) {
  const { holdId } = await params;
  notFoundUnlessUuid(holdId);
  const organizationId = await requireOrgId();
  const [detail, ctx] = await Promise.all([getDirectBookingDetailByHoldId(holdId, organizationId), getCurrentUserContext()]);
  if (!detail) notFound();
  const { hold, request, villaName, villaCode, managementModel, nights, coverage, blockedSourceCount, deposit, booking } = detail;
  const photos = await getVillaHeroUrls([hold.villaId]).catch((): Record<string, string> => ({}));
  const canSeeMoney = hasPermission(ctx, "direct_booking.deposit.read");
  const active = hold.status === "active";
  const canRelease = active && hasPermission(ctx, "direct_booking.write");
  const guest = request && [request.guestFirstName, request.guestLastName].filter(Boolean).join(" ");
  const acts = (
    <>
      {request && (
        <Link href={`${HOME}/requests/${request.id}`} className="btn btn-accent">
          Open the request
        </Link>
      )}
      {booking && (
        <Link href={`/dashboard/bookings/${booking.id}`} className={request ? "btn" : "btn btn-accent"}>
          Booking {booking.bookingCode}
        </Link>
      )}
      {canRelease && <CancelHoldButton id={hold.id} />}
    </>
  );

  return (
    <div className="work case-page">
      <Crumbs links={[CRUMB, { href: `${HOME}/holds`, label: "Held dates" }]} />
      <StayCase
        photo={photos[hold.villaId]}
        villa={villaName ?? "Villa"}
        code={villaCode}
        title={guest ?? "Guest without a name"}
        facts={[guestsSaid(hold.guestCount), hold.holdCode, active ? `Held until ${stayMoment(hold.expiresAt)}` : `Held ${stayMoment(hold.createdAt)}`]}
        said={holdSaid(hold.status)}
        price={sum(hold.totalMinor, hold.currency)}
        priceSub={`${sum(hold.averageNightlyMinor, hold.currency)} a night on average`}
        stay={hold}
        actions={request || booking || canRelease ? acts : undefined}
      />
      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="Price">
            <PriceLines snapshot={hold.quoteSnapshotJson} totalMinor={hold.totalMinor} currency={hold.currency} />
          </WorkCard>
          <WorkCard title="Who closes these nights" note={blockedSourceCount > 0 ? "Something else is in the calendar on these nights." : "Only this guest."}>
            <CoverageStrip nights={nights} rows={coverage} />
          </WorkCard>
        </main>
        <aside className="case-side">
          <section>
            <h2>Contacts</h2>
            {request ? (
              <>
                <b>{request.guestPhone ?? "No phone"}</b>
                <p>{[request.guestEmail, request.guestCountry].filter(Boolean).join(", ")}</p>
              </>
            ) : (
              <p>The guest has not left a name yet. A request opens when the guest does.</p>
            )}
          </section>
          {request && (request.specialRequests || request.arrivalTime) && (
            <section>
              <h2>Asked for</h2>
              {request.specialRequests && <p>{request.specialRequests}</p>}
              {request.arrivalTime && <p>Arrives at {request.arrivalTime}</p>}
            </section>
          )}
          {canSeeMoney && (
            <section>
              <h2>Payment</h2>
              {deposit ? (
                <>
                  <b>
                    <Link href={`${HOME}/deposits/${deposit.id}`}>{sum(deposit.amountMinor, deposit.currency)}</Link>
                  </b>
                  <p>{moneyState({ status: deposit.status, attention: null, returnedMinor: 0n }).label}</p>
                </>
              ) : (
                <p>No payment yet. It opens with the guest&apos;s request.</p>
              )}
            </section>
          )}
          <section>
            <h2>Income</h2>
            <p>{INCOME[managementModel ?? ""] ?? "The villa has no income scheme yet."}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
