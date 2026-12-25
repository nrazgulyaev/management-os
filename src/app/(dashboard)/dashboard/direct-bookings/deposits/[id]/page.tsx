import { humanize } from "@/lib/display";
import { notFound } from "next/navigation";
import { formatMoment } from "@/features/booking-site/pure";
import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import {
  getDepositById,
  listDepositEvents,
} from "@/features/direct-booking/deposits";
import { requireOrgId } from "@/features/auth/require-org";
import {
  CancelDepositButton,
  MarkDepositFailedForm,
  MarkDepositPaidButton,
} from "@/components/direct-booking/deposit-buttons";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { AccessForbidden } from "@/components/auth/access-forbidden";
import { StayMoneyPanel } from "@/components/direct-booking/stay-money-panel";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getStayMoney } from "@/features/direct-booking/stay-money";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Deposit detail" };
export const dynamic = "force-dynamic";

export default async function DepositDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.deposit.read")) {
    return <AccessForbidden backHref="/dashboard" backLabel="Back to dashboard" />;
  }
  const organizationId = await requireOrgId();
  const deposit = await getDepositById(id, organizationId);
  if (!deposit) notFound();
  const events = await listDepositEvents(id, 100, organizationId);
  const money = await safeQuery("deposit.money", getStayMoney(organizationId, { depositId: id }), null, 8000);
  const isPayable =
    deposit.status === "draft" ||
    deposit.status === "pending" ||
    deposit.status === "requires_action";
  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/direct-bookings">Direct bookings</Link> /{" "}
            <Link href="/dashboard/direct-bookings/deposits">Deposits</Link> /{" "}
            <span>{deposit.depositCode}</span>
          </div>
          <h1>{deposit.depositCode}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            {deposit.requestId ? "Payment of a direct booking" : "Payment"} · {deposit.currency}
          </p>
        </div>
              </div>

      <div className="flex flex-col gap-10">
        {money ? (
          <StayMoneyPanel money={money} canRefund={hasPermission(ctx, "direct_booking.deposit.refund")} />
        ) : (
          <p role="alert" className="text-[13px] text-danger m-0">The payment details could not be loaded. Reload the page before you act on it.</p>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {deposit.requestId && (
            <Link href={`/dashboard/direct-bookings/requests/${deposit.requestId}`} className="inline-flex items-center min-h-[44px] text-accent underline">
              Open the request
            </Link>
          )}
          {money?.bookingId && (
            <Link href={`/dashboard/bookings/${money.bookingId}`} className="inline-flex items-center min-h-[44px] text-accent underline">
              Open the booking
            </Link>
          )}
        </div>

        {isPayable && <div>
          <h2 className="section-title">Actions</h2>
          <Card padding="default">
            <div className="flex flex-col gap-3">
              {isPayable && <MarkDepositPaidButton id={deposit.id} />}
              {isPayable && <MarkDepositFailedForm id={deposit.id} />}
              {isPayable && <CancelDepositButton id={deposit.id} />}
            </div>
          </Card>
        </div>}

        <div>
          <h2 className="section-title">Timeline</h2>
          {events.length === 0 ? (
            <Card padding="default">
              <p className="text-xs text-ink-tertiary m-0">No events yet.</p>
            </Card>
          ) : (
            <ul className="rounded-md border border-line-soft bg-surface divide-y divide-line-soft">
              {events.map((e) => (
                <li key={e.id} className="px-4 py-3 flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-ink font-medium">
                      {e.eventType.replace(/_/g, " ")}
                    </span>
                    <span className="text-[11px] font-mono text-ink-tertiary">
                      {formatMoment(e.createdAt, "en")}
                    </span>
                  </div>
                  <span className="text-xs text-ink-tertiary first-letter:uppercase">
                    {humanize(e.actorType)}
                    {e.message ? ` — ${e.message}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}
