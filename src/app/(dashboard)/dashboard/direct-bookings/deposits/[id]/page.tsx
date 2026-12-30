import Link from "next/link";
import { notFound } from "next/navigation";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { CancelDepositButton, MarkDepositFailedForm, MarkDepositPaidButton } from "@/components/direct-booking/deposit-buttons";
import { StayMoneyPanel } from "@/components/direct-booking/stay-money-panel";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDepositById, listDepositEvents } from "@/features/direct-booking/deposits";
import { staysOfHolds } from "@/features/direct-booking/services";
import { getStayMoney } from "@/features/direct-booking/stay-money";
import { sum } from "@/features/direct-booking/words";
import { safeQuery } from "@/lib/development/safe-query";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";
import { History, HOME, stayWhen } from "../../_rows";

export const metadata = { title: "Payment" };
export const dynamic = "force-dynamic";

export default async function DepositDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.deposit.read")) return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  const organizationId = await requireOrgId();
  const deposit = await getDepositById(id, organizationId);
  if (!deposit) notFound();
  const [events, money, stays] = await Promise.all([
    listDepositEvents(id, 100, organizationId),
    safeQuery("deposit.money", getStayMoney(organizationId, { depositId: id }), null, 8000),
    staysOfHolds(organizationId, [deposit.holdId]),
  ]);
  const stay = deposit.holdId ? stays.get(deposit.holdId) : undefined;
  const open = ["draft", "pending", "requires_action"].includes(deposit.status) && hasPermission(ctx, "direct_booking.deposit.write");

  return (
    <div className="work case-page">
      <WorkHead
        crumb={{ href: `${HOME}/deposits`, label: "Payments" }}
        title={stay?.guest ?? stay?.villa ?? deposit.depositCode}
        lead={stay ? `${stay.villa}, ${stayWhen(stay)}` : `Payment ${deposit.depositCode}`}
        actions={
          open && (
            <>
              <CancelDepositButton id={deposit.id} />
              <MarkDepositFailedForm id={deposit.id} />
              {hasPermission(ctx, "direct_booking.deposit.mark_paid") && <MarkDepositPaidButton id={deposit.id} />}
            </>
          )
        }
      />
      <div className="case-cols">
        <main className="case-stack">
          {money ? (
            <StayMoneyPanel money={money} canRefund={hasPermission(ctx, "direct_booking.deposit.refund")} />
          ) : (
            <p role="alert" className="work-card case-none">
              The payment could not be loaded. Reload the page before you do anything with it.
            </p>
          )}
          <WorkCard title="What happened">
            <History events={events} />
          </WorkCard>
        </main>
        <aside className="case-side">
          <section>
            <h2>Sum</h2>
            <b>{sum(deposit.amountMinor, deposit.currency)}</b>
            {deposit.balanceDueMinor != null && deposit.balanceDueMinor > 0n && <p>{sum(deposit.balanceDueMinor, deposit.currency)} to pay later</p>}
          </section>
          {open && deposit.expiresAt && (
            <section>
              <h2>Pay until</h2>
              <b>{stayMoment(deposit.expiresAt)}</b>
            </section>
          )}
          <section>
            <h2>Belongs to</h2>
            <div className="ways">
              {deposit.requestId && <Link href={`${HOME}/requests/${deposit.requestId}`}>Request</Link>}
              {deposit.holdId && <Link href={`${HOME}/${deposit.holdId}`}>Held dates</Link>}
              {money?.bookingId && <Link href={`/dashboard/bookings/${money.bookingId}`}>Booking</Link>}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
