import Link from "next/link";
import { notFound } from "next/navigation";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { ReverseLinkForm } from "@/components/direct-booking/reconcile-buttons";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDirectBookingFinanceLinkById } from "@/features/direct-booking/finance-reconciliation";
import { staysOfHolds } from "@/features/direct-booking/services";
import { incomeSaid, sum } from "@/features/direct-booking/words";
import { humanize } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";
import { HOME, stayWhen } from "../../_rows";

export const metadata = { title: "Income of a direct booking" };
export const dynamic = "force-dynamic";

const HELP: Record<string, string> = {
  pending: "It waits for the next check. You can add it from the request.",
  posted: "The owner sees this income in the monthly statement.",
  skipped_no_booking: "The request has not become a booking yet. The income is added after that.",
  skipped_locked_period: "The month was already closed when the money came. Open the month, then add the income again.",
  failed: "The income was not added.",
  reversed: "The income was taken out of the statement.",
};

export default async function FinanceLinkDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const organizationId = await requireOrgId();
  const link = await getDirectBookingFinanceLinkById(id, organizationId);
  if (!link) notFound();
  const [stays, ctx] = await Promise.all([staysOfHolds(organizationId, [link.holdId]), getCurrentUserContext()]);
  const stay = link.holdId ? stays.get(link.holdId) : undefined;
  const lab = incomeSaid(link.status);
  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: `${HOME}/reconciliation`, label: "Income in statements" }}
        title={stay?.guest ?? stay?.villa ?? link.linkCode}
        lead={stay ? `${stay.villa}, ${stayWhen(stay)}` : link.linkCode}
        actions={link.status === "posted" && hasPermission(ctx, "direct_booking.reconcile.reverse") && <ReverseLinkForm id={link.id} />}
      />
      <div className="case-cols">
        <main className="case-stack">
          <WorkCard title="Money">
            <ul className="money-lines">
              <li>
                <div>
                  <b>Price of the stay</b>
                </div>
                <span>{sum(link.grossAmountMinor, link.currency)}</span>
              </li>
              <li>
                <div>
                  <b>Paid by the guest</b>
                </div>
                <span>{sum(link.depositAmountMinor, link.currency)}</span>
              </li>
            </ul>
            <p className="money-total" data-due={link.balanceDueMinor > 0n || undefined}>
              {link.balanceDueMinor > 0n ? "Still to pay" : "Paid in full"} <b>{sum(link.balanceDueMinor, link.currency)}</b>
            </p>
          </WorkCard>
          {link.error && (
            <WorkCard title="What went wrong">
              <p className="case-text">{humanize(link.error)}</p>
            </WorkCard>
          )}
        </main>
        <aside className="case-side">
          <section>
            <h2>State</h2>
            <b>{lab.label}</b>
            <p>{HELP[link.status]}</p>
            {link.postedAt && <p>Added {stayMoment(link.postedAt)}</p>}
            {link.reversedAt && <p>Taken back {stayMoment(link.reversedAt)}</p>}
          </section>
          <section>
            <h2>Belongs to</h2>
            <div className="ways">
              {link.bookingId && <Link href={`/dashboard/bookings/${link.bookingId}`}>Booking</Link>}
              {link.requestId && <Link href={`${HOME}/requests/${link.requestId}`}>Request</Link>}
              {link.depositId && <Link href={`${HOME}/deposits/${link.depositId}`}>Payment</Link>}
              {link.holdId && <Link href={`${HOME}/${link.holdId}`}>Held dates</Link>}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
