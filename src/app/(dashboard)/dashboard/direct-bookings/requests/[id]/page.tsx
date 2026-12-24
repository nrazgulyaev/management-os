import { humanize, showDate } from "@/lib/display";
import Link from "next/link";
import { formatMoment } from "@/features/booking-site/pure";
import { notFound } from "next/navigation";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { getRequestDetailById } from "@/features/direct-booking/services";
import { getDepositForRequest } from "@/features/direct-booking/deposits";
import { requireOrgId } from "@/features/auth/require-org";
import { adminDepositStatusLabel } from "@/features/direct-booking/deposits-pure";
import {
  ApproveRequestForm,
  ConvertToBookingButton,
  MarkUnderReviewButton,
  RejectRequestForm,
} from "@/components/direct-booking/admin-buttons";
import {
  CancelDepositButton,
  CreateOrRecreateSessionButton,
  MarkDepositFailedForm,
  MarkDepositPaidButton,
} from "@/components/direct-booking/deposit-buttons";
import { PostRevenueButton } from "@/components/direct-booking/reconcile-buttons";
import {
  getCurrentUserContext,
  hasPermission,
} from "@/features/auth/permissions";
import {
  calculateBalanceDue,
  directBookingFinanceStatusLabel,
} from "@/features/direct-booking/finance-pure";
import { and, eq } from "drizzle-orm";
import { holdChildOwnedByOrg } from "@/features/direct-booking/org-scope";
import { getDb } from "@/lib/db/client";
import {
  directBookingGuestStatusSnapshots,
  directBookingGuestNotifications,
  directBookingGuestMessageThreads,
} from "@/lib/db/schema/direct-booking-guest";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { StayMoneyPanel } from "@/components/direct-booking/stay-money-panel";
import { getStayMoney } from "@/features/direct-booking/stay-money";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata = { title: "Direct booking request" };
export const dynamic = "force-dynamic";

const STATUS_TONES: Record<
  string,
  "info" | "ok" | "warn" | "soft" | "danger"
> = {
  submitted: "info",
  under_review: "info",
  approved: "ok",
  rejected: "warn",
  expired: "warn",
  cancelled: "soft",
  converted: "ok",
};

/** Map the shared status-label tones onto handoff badge tones. */
const BADGE_TONE: Record<
  "info" | "success" | "warning" | "neutral" | "danger",
  "info" | "ok" | "warn" | "soft" | "danger"
> = {
  info: "info",
  success: "ok",
  warning: "warn",
  neutral: "soft",
  danger: "danger",
};

export default async function DirectBookingRequestDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  // TENANCY: resolve the caller's org up front and AND it into the request load
  // so a cross-org request id → notFound(). Reused below to scope the deposit
  // read and the inline guest-status selects.
  const organizationId = await requireOrgId();
  const detail = await getRequestDetailById(id, organizationId);
  if (!detail) notFound();
  // Director / super_admin / booking_manager (holders of `direct_booking.manage`)
  // may convert without a paid deposit. Same flag the action re-checks.
  const ctx = await getCurrentUserContext();
  const canOverrideConvert = hasPermission(ctx, "direct_booking.manage");
  const { request: r, hold, villaCode, events, booking } = detail;
  const canSeeMoney = hasPermission(ctx, "direct_booking.deposit.read");
  const deposit = canSeeMoney ? await getDepositForRequest(r.id, organizationId) : null;
  const money = canSeeMoney && deposit ? await safeQuery("request.money", getStayMoney(organizationId, { requestId: r.id }), null, 8000) : null;
  const db = getDb();
  let guestSnapshot: typeof directBookingGuestStatusSnapshots.$inferSelect | null =
    null;
  let lastGuestNotification:
    | typeof directBookingGuestNotifications.$inferSelect
    | null = null;
  let guestThread:
    | typeof directBookingGuestMessageThreads.$inferSelect
    | null = null;
  if (db) {
    // TENANCY: these three selects key off the now-org-verified request
    // (r.id / r.holdId came from getRequestDetailById, which is org-gated).
    // AND the caller's org into each as defence-in-depth.
    const [snap] = await db
      .select()
      .from(directBookingGuestStatusSnapshots)
      .where(
        and(
          eq(directBookingGuestStatusSnapshots.holdId, r.holdId),
          holdChildOwnedByOrg(
            directBookingGuestStatusSnapshots.organizationId,
            directBookingGuestStatusSnapshots.holdId,
            organizationId,
          ),
        ),
      )
      .limit(1);
    guestSnapshot = snap ?? null;
    const [latest] = await db
      .select()
      .from(directBookingGuestNotifications)
      .where(
        and(
          eq(directBookingGuestNotifications.requestId, r.id),
          holdChildOwnedByOrg(
            directBookingGuestNotifications.organizationId,
            directBookingGuestNotifications.holdId,
            organizationId,
          ),
        ),
      )
      .orderBy(directBookingGuestNotifications.createdAt)
      .limit(1);
    lastGuestNotification = latest ?? null;
    const [thread] = await db
      .select()
      .from(directBookingGuestMessageThreads)
      .where(
        and(
          eq(directBookingGuestMessageThreads.requestId, r.id),
          holdChildOwnedByOrg(
            directBookingGuestMessageThreads.organizationId,
            directBookingGuestMessageThreads.holdId,
            organizationId,
          ),
        ),
      )
      .limit(1);
    guestThread = thread ?? null;
  }
  const depositLab = deposit
    ? adminDepositStatusLabel(
        deposit.status as Parameters<typeof adminDepositStatusLabel>[0],
      )
    : null;
  const depositIsPayable =
    deposit &&
    (deposit.status === "draft" ||
      deposit.status === "pending" ||
      deposit.status === "requires_action");
  const depositIsPaid =
    deposit &&
    (deposit.status === "paid" || deposit.status === "manually_marked_paid");
  return (
    <div className="flex flex-col gap-10">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/direct-bookings">Direct bookings</Link> /{" "}
            <Link href="/dashboard/direct-bookings/requests">Requests</Link> /{" "}
            <span>{r.requestCode}</span>
          </div>
          <h1>{r.requestCode}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            {`${villaCode ?? "—"} · ${showDate(hold?.checkIn)} → ${showDate(hold?.checkOut)}`}
          </p>
        </div>
        <div className="actions">
          <HandoffBadge tone={STATUS_TONES[r.status] ?? "soft"}>
            {r.status.replace("_", " ")}
          </HandoffBadge>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 flex flex-col gap-6">
          <div>
            <h2 className="section-title">Guest</h2>
            <Card padding="default">
              <dl className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <Pair label="Email" value={r.guestEmail} mono />
                <Pair label="Phone" value={r.guestPhone ?? "—"} mono />
                <Pair label="Country" value={r.guestCountry ?? "—"} />
                <Pair label="Guest count" value={String(r.guestCount)} />
                <Pair label="Arrival time" value={r.arrivalTime ?? "—"} />
                <Pair label="Purpose" value={r.purposeOfStay ?? "—"} />
              </dl>
              {r.specialRequests && (
                <p className="mt-3 text-sm text-ink-secondary">
                  {r.specialRequests}
                </p>
              )}
            </Card>
          </div>

          <div>
            <h2 className="section-title">Quote snapshot</h2>
            <Card padding="default">
              {hold ? (
                <pre className="rounded-md border border-line-soft bg-canvas p-4 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap m-0">
                  {JSON.stringify(hold.quoteSnapshotJson, null, 2)}
                </pre>
              ) : (
                <p className="text-xs text-ink-tertiary m-0">
                  Hold no longer exists.
                </p>
              )}
            </Card>
          </div>

          <div>
            <h2 className="section-title">Timeline</h2>
            <Card padding="none">
              {events.length === 0 ? (
                <p className="text-xs text-ink-tertiary p-4 m-0">
                  No events yet.
                </p>
              ) : (
                <ul className="divide-y divide-line-soft">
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
            </Card>
          </div>
        </div>

        <aside className="flex flex-col gap-6">
          <div>
            <h2 className="section-title">Decision</h2>
            <Card padding="default">
              <div className="flex flex-col gap-3">
                {r.status === "submitted" && <MarkUnderReviewButton id={r.id} />}
                {(r.status === "submitted" || r.status === "under_review") && (
                  <>
                    <ApproveRequestForm id={r.id} />
                    <RejectRequestForm id={r.id} />
                  </>
                )}
                {(r.status === "approved" || r.status === "submitted" || r.status === "under_review") && (
                  <ConvertToBookingButton
                    id={r.id}
                    canOverride={canOverrideConvert}
                  />
                )}
              </div>
            </Card>
          </div>

          {money && <StayMoneyPanel money={money} canRefund={hasPermission(ctx, "direct_booking.deposit.refund")} showLink />}

          {canSeeMoney && <div>
            <h2 className="section-title">Payment link</h2>
            <Card padding="default">
            {deposit && depositLab ? (
              <div className="flex flex-col gap-3">
                <div className="rounded-md border border-line-soft bg-canvas p-3 flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <Link
                      href={`/dashboard/direct-bookings/deposits/${deposit.id}`}
                      className="font-mono text-xs text-ink hover:underline underline-offset-4"
                    >
                      {deposit.depositCode}
                    </Link>
                    <HandoffBadge tone={BADGE_TONE[depositLab.tone]}>
                      {depositLab.label}
                    </HandoffBadge>
                  </div>
                  <span className="text-xs text-ink-tertiary">
                    {(deposit.amountMinor / 100n).toString()}.
                    {String(deposit.amountMinor % 100n).padStart(2, "0")}{" "}
                    {deposit.currency} · {deposit.providerKey}
                  </span>
                  {deposit.paymentUrl && (
                    <span className="font-mono text-[10px] text-ink-tertiary break-all">
                      {deposit.paymentUrl}
                    </span>
                  )}
                </div>
                <CreateOrRecreateSessionButton
                  requestId={r.id}
                  totalMinor={hold?.totalMinor.toString() ?? "0"}
                  currency={hold?.currency ?? "USD"}
                />
                {depositIsPayable && (
                  <>
                    <MarkDepositPaidButton id={deposit.id} />
                    <MarkDepositFailedForm id={deposit.id} />
                    <CancelDepositButton id={deposit.id} />
                  </>
                )}
              </div>
            ) : (
              <CreateOrRecreateSessionButton
                requestId={r.id}
                totalMinor={hold?.totalMinor.toString() ?? "0"}
                currency={hold?.currency ?? "USD"}
              />
            )}
            </Card>
          </div>}

          {canSeeMoney && <div>
            <h2 className="section-title">Finance</h2>
            <Card padding="default">
              <div className="rounded-md border border-line-soft bg-canvas p-3 flex flex-col gap-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-ink-tertiary">Bridge status</span>
                  <HandoffBadge
                    tone={
                      BADGE_TONE[
                        directBookingFinanceStatusLabel(
                          r.financeBridgeStatus as Parameters<
                            typeof directBookingFinanceStatusLabel
                          >[0],
                        ).tone
                      ]
                    }
                  >
                    {
                      directBookingFinanceStatusLabel(
                        r.financeBridgeStatus as Parameters<
                          typeof directBookingFinanceStatusLabel
                        >[0],
                      ).label
                    }
                  </HandoffBadge>
                </div>
                {hold && deposit && (
                  <div className="flex items-center justify-between">
                    <span className="text-ink-tertiary">Balance due</span>
                    <span className="font-mono">
                      {(
                        calculateBalanceDue(hold.totalMinor, deposit.amountMinor) /
                        100n
                      ).toString()}
                      .
                      {String(
                        calculateBalanceDue(hold.totalMinor, deposit.amountMinor) %
                          100n,
                      ).padStart(2, "0")}{" "}
                      {hold.currency}
                    </span>
                  </div>
                )}
                {r.financeLinkId && (
                  <Link
                    href={`/dashboard/direct-bookings/reconciliation/${r.financeLinkId}`}
                    className="text-ink hover:underline underline-offset-4"
                  >
                    Open finance link
                  </Link>
                )}
              </div>
              {r.status === "converted" && depositIsPaid && (
                <div className="mt-3">
                  <PostRevenueButton requestId={r.id} />
                </div>
              )}
            </Card>
          </div>}

          {(guestSnapshot || lastGuestNotification || guestThread) && (
            <div>
              <h2 className="section-title">Guest status</h2>
              <Card padding="default">
                <div className="rounded-md border border-line-soft bg-canvas p-3 flex flex-col gap-1 text-xs">
                  {guestSnapshot && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-ink-tertiary">Public stage</span>
                        <HandoffBadge tone="info">
                          {guestSnapshot.publicStage.replace(/_/g, " ")}
                        </HandoffBadge>
                      </div>
                      <div className="text-ink">{guestSnapshot.headline}</div>
                    </>
                  )}
                  {lastGuestNotification && (
                    <div className="text-ink-tertiary">
                      Last guest update:{" "}
                      <span className="text-ink">
                        {lastGuestNotification.publicTitle}
                      </span>
                    </div>
                  )}
                  {guestThread && (
                    <div className="flex items-center justify-between">
                      <span className="text-ink-tertiary">Unread (staff)</span>
                      {guestThread.staffUnreadCount > 0 ? (
                        <HandoffBadge tone="warn">
                          {guestThread.staffUnreadCount}
                        </HandoffBadge>
                      ) : (
                        <span className="text-ink-tertiary">0</span>
                      )}
                    </div>
                  )}
                  {guestThread && (
                    <Link
                      href={`/dashboard/direct-bookings/messages/${guestThread.id}`}
                      className="text-ink hover:underline underline-offset-4"
                    >
                      Open thread
                    </Link>
                  )}
                  {guestSnapshot && (
                    <Link
                      href={`/dashboard/direct-bookings/guest-status/${guestSnapshot.id}`}
                      className="text-ink hover:underline underline-offset-4"
                    >
                      Open snapshot
                    </Link>
                  )}
                </div>
              </Card>
            </div>
          )}

          {booking && (
            <div>
              <h2 className="section-title">Booking</h2>
              <Card padding="default">
                <Link
                  href={`/dashboard/bookings/${booking.id}`}
                  className="text-sm text-ink hover:underline underline-offset-4"
                >
                  {booking.bookingCode} ({humanize(booking.status)})
                </Link>
              </Card>
            </div>
          )}

          {r.decisionNote && (
            <div>
              <h2 className="section-title">Notes</h2>
              <Card padding="default">
                <p className="text-xs text-ink-tertiary m-0">{r.decisionNote}</p>
              </Card>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Pair({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-md border border-line-soft bg-surface p-4">
      <dt className="text-[10px] uppercase tracking-widest text-ink-tertiary">{label}</dt>
      <dd className={`mt-1 text-ink ${mono ? "font-mono text-xs" : "text-sm"}`}>{value}</dd>
    </div>
  );
}
