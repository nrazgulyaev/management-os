import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { requireOrgId } from "@/features/auth/require-org";
import { soldAsLabel } from "@/features/direct-booking/sold-as";
import { getDepositMetrics } from "@/features/direct-booking/deposits";
import { getReconciliationMetrics } from "@/features/direct-booking/finance-reconciliation";
import { getDirectBookingMetrics, listDirectBookingHolds, listDirectBookingRequests } from "@/features/direct-booking/services";
import { requestSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { trace } from "@/lib/observability/perf";
import { stayMoment } from "@/lib/stay-dates";
import { HOME, StayRow, stayWhen } from "./_rows";

export const metadata = { title: "Direct bookings" };
export const dynamic = "force-dynamic";

const PAGE = HOME;
const WAITS = ["submitted", "under_review", "approved"];

export default async function DirectBookingsHub() {
  const organizationId = await requireOrgId();
  const [m, dep, recon, holds, requests] = await Promise.all([
    trace(PAGE, "getDirectBookingMetrics", () => getDirectBookingMetrics(organizationId)),
    trace(PAGE, "getDepositMetrics", () => getDepositMetrics(organizationId)),
    trace(PAGE, "getReconciliationMetrics", () => getReconciliationMetrics(organizationId)),
    trace(PAGE, "listDirectBookingHolds", () => listDirectBookingHolds(organizationId, { status: "active", limit: 60 })),
    trace(PAGE, "listDirectBookingRequests", () => listDirectBookingRequests(organizationId, { limit: 100 })),
  ]);
  const waiting = requests.filter((r) => WAITS.includes(r.request.status));
  // A hold with a request is shown once, as the request.
  const asked = new Set(requests.map((r) => r.request.holdId));
  const loose = holds.filter((h) => !asked.has(h.hold.id));
  const photos = await getVillaHeroUrls([...new Set([...waiting.map((r) => r.request.villaId), ...loose.map((h) => h.hold.villaId)])]).catch((): Record<string, string> => ({}));
  const nothing = requests.length === 0 && holds.length === 0 && dep.collected.length === 0;

  const links = [
    { href: `${HOME}/deposits`, label: "Payments" },
    { href: `${HOME}/messages`, label: "Messages" },
    { href: `${HOME}/holds`, label: "All held dates" },
    { href: `${HOME}/requests`, label: "All requests" },
    { href: `${HOME}/guest-status`, label: "What guests see" },
    { href: `${HOME}/reconciliation`, label: "Income in statements" },
  ];

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Direct bookings"
        lead="Guests who book with you, not through a platform. No commission."
        actions={
          <>
            <Link href={`${HOME}/site`} className="btn btn-secondary">
              Booking site
            </Link>
            <Link href={`${HOME}/new`} className="btn btn-primary">
              Hold dates for a guest
            </Link>
          </>
        }
      />
      {nothing ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No direct bookings yet"
          actions={
            <>
              <Link href={`${HOME}/new`} className="btn btn-primary">
                Hold dates for a guest
              </Link>
              <Link href={`${HOME}/site`} className="btn btn-secondary">
                Set up the booking site
              </Link>
            </>
          }
        >
          When a guest writes or calls you, hold the dates here. Guests of your own booking site appear by themselves.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Waiting for you", value: waiting.length, sub: waiting.length > 0 ? `${m.submittedRequests} new` : "Every request is answered" }}
            rest={[
              { label: "Dates held", value: m.activeHolds, sub: m.expiringSoon > 0 ? `${m.expiringSoon} run out in 5 minutes` : "Closed for others", tone: m.expiringSoon > 0 ? "warn" : undefined },
              { label: "Not paid yet", value: dep.pending, sub: dep.failed > 0 ? `${dep.failed} failed or ran out` : "Payments open" },
              { label: "Received", value: <span className="figs-words">{dep.collected[0] ? sum(dep.collected[0].minor, dep.collected[0].currency) : "Nothing yet"}</span>, sub: dep.collected[1] ? `and ${sum(dep.collected[1].minor, dep.collected[1].currency)}` : "From guests" },
              { label: "Became bookings", value: `${Math.round(m.conversionRate * 100)}%`, sub: "Of all requests" },
            ]}
          />
          {recon.unposted > 0 && (
            <section className="work-card ask">
              <p className="case-text">
                {recon.unposted === 1 ? "One paid booking is" : `${recon.unposted} paid bookings are`} not in the owner&apos;s statement yet.
              </p>
              <Link href={`${HOME}/reconciliation`} className="btn btn-secondary">
                Look at the income
              </Link>
            </section>
          )}
          <WorkCard title="Requests" count={waiting.length || undefined} note="A guest left a name and waits for an answer or a payment." aside={<Link href={`${HOME}/requests`}>All requests</Link>}>
            {waiting.length === 0 ? (
              <p className="case-none">Nobody is waiting.</p>
            ) : (
              <ul className="stays repairs direct">
                {waiting.map(({ request: r, hold, villaName, villaCode }) => (
                  <StayRow
                    key={r.id}
                    photo={photos[r.villaId]}
                    code={villaCode}
                    href={`${HOME}/requests/${r.id}`}
                    title={[r.guestFirstName, r.guestLastName].filter(Boolean).join(" ")}
                    sub={[soldAsLabel(hold?.quoteSnapshotJson, villaName ?? villaCode), hold && stayWhen(hold)].filter(Boolean).join(", ")}
                    main={hold ? sum(hold.totalMinor, hold.currency) : "No price"}
                    mainSub={`Sent ${stayMoment(r.createdAt)}`}
                    said={requestSaid(r.status)}
                  />
                ))}
              </ul>
            )}
          </WorkCard>
          {loose.length > 0 && (
            <WorkCard title="Dates held without a name" count={loose.length} note="The guest chose the dates and has not finished." aside={<Link href={`${HOME}/holds`}>All held dates</Link>}>
              <ul className="stays repairs direct">
                {loose.map(({ hold: h, villaName, villaCode }) => (
                  <StayRow
                    key={h.id}
                    photo={photos[h.villaId]}
                    code={villaCode}
                    href={`${HOME}/${h.id}`}
                    title={soldAsLabel(h.quoteSnapshotJson, villaName ?? villaCode) ?? "Villa"}
                    sub={stayWhen(h)}
                    main={sum(h.totalMinor, h.currency)}
                    mainSub={h.holdCode}
                    said={{ label: `Until ${stayMoment(h.expiresAt)}`, tone: "warn" }}
                  />
                ))}
              </ul>
            </WorkCard>
          )}
          <WorkLinks label="More about direct bookings" links={links} />
        </>
      )}
      {nothing && (
        <WorkLinks
          label="Sell directly"
          links={[
            { href: `${HOME}/coupons`, label: "Coupons" },
            { href: `${HOME}/offers`, label: "Personal offers" },
          ]}
        />
      )}
    </div>
  );
}
