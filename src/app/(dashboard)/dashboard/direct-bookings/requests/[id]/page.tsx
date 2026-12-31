import { and, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { ApproveRequestForm, ConvertToBookingButton, MarkUnderReviewButton, RejectRequestForm } from "@/components/direct-booking/admin-buttons";
import { CancelDepositButton, CreateOrRecreateSessionButton, MarkDepositFailedForm, MarkDepositPaidButton } from "@/components/direct-booking/deposit-buttons";
import { PostRevenueButton } from "@/components/direct-booking/reconcile-buttons";
import { StayMoneyPanel } from "@/components/direct-booking/stay-money-panel";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDepositForRequest } from "@/features/direct-booking/deposits";
import { calculateBalanceDue } from "@/features/direct-booking/finance-pure";
import { holdChildOwnedByOrg } from "@/features/direct-booking/org-scope";
import { getRequestDetailById } from "@/features/direct-booking/services";
import { soldAs } from "@/features/direct-booking/sold-as";
import { getStayMoney } from "@/features/direct-booking/stay-money";
import { onlineCharge } from "@/features/direct-booking/stay-payments";
import { guestsSaid, incomeSaid, requestSaid, stageSaid, sum } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { getDb } from "@/lib/db/client";
import { directBookingGuestMessageThreads, directBookingGuestNotifications, directBookingGuestStatusSnapshots } from "@/lib/db/schema/direct-booking-guest";
import { safeQuery } from "@/lib/development/safe-query";
import { humanize } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";
import { Crumbs, CRUMB, History, HOME, PriceLines, StayCase } from "../../_rows";

export const metadata = { title: "Direct booking request" };
export const dynamic = "force-dynamic";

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
  // Who may book without a paid deposit. The action checks the same.
  const ctx = await getCurrentUserContext();
  const { request: r, hold, villaName, villaCode, events, booking } = detail;
  const canOverrideConvert =
    hasPermission(ctx, "direct_booking.manage") ||
    (hasPermission(ctx, "direct_booking.convert") && !!hold && !(await onlineCharge(organizationId, hold.totalMinor, hold.currency)));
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
      .orderBy(desc(directBookingGuestNotifications.createdAt))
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
  const photos = await getVillaHeroUrls([r.villaId]).catch((): Record<string, string> => ({}));
  const pool = soldAs(hold?.quoteSnapshotJson);
  const canPay = canSeeMoney && hasPermission(ctx, "direct_booking.deposit.write");
  const payable = !!deposit && ["draft", "pending", "requires_action"].includes(deposit.status);
  const paid = !!deposit && ["paid", "manually_marked_paid"].includes(deposit.status);
  const fresh = r.status === "submitted" || r.status === "under_review";
  const bookable = fresh || r.status === "approved";
  const balance = hold && deposit ? calculateBalanceDue(hold.totalMinor, deposit.amountMinor) : 0n;
  const income = incomeSaid(r.financeBridgeStatus);
  const canApprove = hasPermission(ctx, "direct_booking.approve");
  const canConvert = hasPermission(ctx, "direct_booking.convert");
  const canMark = hasPermission(ctx, "direct_booking.deposit.mark_paid");
  const acts = (
    <>
      {canConvert && r.status === "approved" && <ConvertToBookingButton id={r.id} paid={paid} canOverride={canOverrideConvert} />}
      {canApprove && fresh && <ApproveRequestForm id={r.id} />}
      {canConvert && fresh && <ConvertToBookingButton id={r.id} paid={paid} canOverride={canOverrideConvert} />}
      {hasPermission(ctx, "direct_booking.write") && r.status === "submitted" && <MarkUnderReviewButton id={r.id} />}
      {canApprove && fresh && <RejectRequestForm id={r.id} />}
    </>
  );
  const showActs = (fresh && canApprove) || (r.status === "approved" && canConvert && (paid || canOverrideConvert));

  return (
    <div className="work case-page">
      <Crumbs links={[CRUMB, { href: `${HOME}/requests`, label: "Requests" }]} />
      <StayCase
        photo={photos[r.villaId]}
        villa={villaName ?? "Villa"}
        code={villaCode}
        title={[r.guestFirstName, r.guestLastName].filter(Boolean).join(" ")}
        facts={[...(pool ? [`Asked for: ${pool.name}`] : []), guestsSaid(r.guestCount), r.requestCode, `Sent ${stayMoment(r.createdAt)}`]}
        said={requestSaid(r.status)}
        price={hold ? sum(hold.totalMinor, hold.currency) : "No price"}
        priceSub={paid ? (balance > 0n ? `${sum(balance, hold!.currency)} to pay later` : "Paid") : "Not paid yet"}
        due={!paid && bookable}
        stay={hold}
        actions={
          booking ? (
            <Link href={`/dashboard/bookings/${booking.id}`} className="btn btn-accent">
              Open booking {booking.bookingCode}
            </Link>
          ) : showActs ? (
            acts
          ) : undefined
        }
      />
      <div className="case-cols">
        <main className="case-stack">
          {r.specialRequests && (
            <WorkCard title="The guest asked for">
              <p className="case-text">{r.specialRequests}</p>
            </WorkCard>
          )}
          {money && <StayMoneyPanel money={money} canRefund={hasPermission(ctx, "direct_booking.deposit.refund")} showLink />}
          {canPay && (payable || (bookable && !paid)) && (
            <WorkCard title="Payment link" note={deposit?.expiresAt && payable ? `Works until ${stayMoment(deposit.expiresAt)}` : undefined}>
              {deposit?.paymentUrl && payable ? (
                <p className="pay-link">{deposit.paymentUrl}</p>
              ) : (
                <p className="case-text">{payable ? "The payment is open, but it has no link. The guest pays you directly and you mark it here." : "Make a link and send it to the guest."}</p>
              )}
              <div className="set-go">
                {canMark && deposit && payable && <MarkDepositPaidButton id={deposit.id} />}
                <CreateOrRecreateSessionButton requestId={r.id} again={payable} />
                {deposit && payable && <MarkDepositFailedForm id={deposit.id} />}
                {deposit && payable && <CancelDepositButton id={deposit.id} />}
              </div>
            </WorkCard>
          )}
          {hold && (
            <WorkCard title="Price">
              <PriceLines snapshot={hold.quoteSnapshotJson} totalMinor={hold.totalMinor} currency={hold.currency} />
            </WorkCard>
          )}
          <WorkCard title="What happened">
            <History events={events} />
          </WorkCard>
        </main>
        <aside className="case-side">
          <section>
            <h2>Contacts</h2>
            <b>{r.guestPhone ? <a href={`tel:${r.guestPhone.replace(/[^+\d]/g, "")}`}>{r.guestPhone}</a> : "No phone"}</b>
            <p>
              <a href={`mailto:${r.guestEmail}`}>{r.guestEmail}</a>
            </p>
          </section>
          <section>
            <h2>The stay</h2>
            {pool && !booking && <p>{`The dates are held in ${villaName ?? villaCode ?? "one villa"}. The system may still choose another villa of ${pool.name}.`}</p>}
            <p>{[r.guestCountry && `From ${r.guestCountry}`, r.purposeOfStay && humanize(r.purposeOfStay), r.arrivalTime ? `Arrives at ${r.arrivalTime}` : "Arrival time not known"].filter(Boolean).join(". ")}</p>
            <div className="ways">
              <Link href={`${HOME}/${r.holdId}`}>Held dates</Link>
            </div>
          </section>
          {(guestSnapshot || guestThread) && (
            <section>
              <h2>What the guest sees</h2>
              {guestSnapshot && <b>{stageSaid(guestSnapshot.publicStage).label}</b>}
              {lastGuestNotification && <p>Last note: {lastGuestNotification.publicTitle}</p>}
              <div className="ways">
                {guestSnapshot && <Link href={`${HOME}/guest-status/${guestSnapshot.id}`}>Guest&apos;s page</Link>}
                {guestThread && <Link href={`${HOME}/messages/${guestThread.id}`}>{guestThread.staffUnreadCount > 0 ? `Messages, ${guestThread.staffUnreadCount} new` : "Messages"}</Link>}
              </div>
            </section>
          )}
          {canSeeMoney && r.status === "converted" && (
            <section>
              <h2>Owner&apos;s statement</h2>
              <p>
                <StateDot tone={income.tone}>{income.label}</StateDot>
              </p>
              {r.financeLinkId && (
                <div className="ways">
                  <Link href={`${HOME}/reconciliation/${r.financeLinkId}`}>Look at the income</Link>
                </div>
              )}
              {paid && r.financeBridgeStatus !== "posted" && hasPermission(ctx, "direct_booking.reconcile.write") && <PostRevenueButton requestId={r.id} />}
            </section>
          )}
          {r.decisionNote && (
            <section>
              <h2>Note of the team</h2>
              <p>{r.decisionNote}</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
