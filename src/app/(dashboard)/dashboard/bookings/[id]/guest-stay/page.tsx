import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { OrderRows } from "@/components/guest-services/order-rows";
import { EntryCodeButton, MakeLinkButton } from "@/components/guest-stays/link-buttons";
import { RevokeTokenButton } from "@/components/guest-stays/revoke-token-button";
import { CODE_STATE, linkState, opened } from "@/components/guest-stays/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getBookingById } from "@/features/bookings/services";
import { listOrdersForBooking } from "@/features/guest-services/services";
import { listTokensForBooking } from "@/features/guest-stays/services";
import { getActiveStubLockForBooking } from "@/features/guest-stays/smart-lock-stub";
import { listVerificationsForToken } from "@/features/guest-stays/verification";
import { getGuestById } from "@/features/guests/services";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayDay, stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Stay of the guest" };
export const dynamic = "force-dynamic";

export default async function BookingGuestStayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const booking = await getBookingById(id);
  if (!booking) notFound();
  const [links, lock, orders, photos, ctx] = await Promise.all([
    listTokensForBooking(id),
    getActiveStubLockForBooking(id),
    listOrdersForBooking(id),
    getVillaHeroUrls([booking.villaId]).catch(() => ({}) as Record<string, string>),
    getCurrentUserContext(),
  ]);
  const now = links.find((t) => t.works);
  const [codes, guest] = await Promise.all([now ? listVerificationsForToken(now.id) : [], booking.guestId ? getGuestById(booking.guestId).catch(() => null) : null]);
  const code = codes[0];
  const codeState = code && (CODE_STATE[code.status === "pending" && code.expiresAt < new Date() ? "expired" : code.status] ?? CODE_STATE.expired!);
  const canManage = hasPermission(ctx, "guest_stay.token.manage");
  const state = now && linkState(now);
  const earlier = links.filter((t) => t.id !== now?.id);
  const photo = photos[booking.villaId];

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/bookings">Bookings</Link>
        <Link href={`/dashboard/bookings/${id}`}>{booking.bookingCode}</Link>
        <span>Stay of the guest</span>
      </nav>
      <section className="case">
        {photo && <div className="shot" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }} aria-hidden />}
        <div className="body">
          <div className="top">
            <div>
              <h1>{booking.guestName || "Guest"}</h1>
              <p>
                <StateDot tone={state?.tone ?? "warn"}>{state?.label ?? "No link yet"}</StateDot>
                <span>
                  {booking.villaCode}, {stayDay(booking.checkIn)} to {stayDay(booking.checkOut)}
                </span>
              </p>
            </div>
            {lock?.codeDisplay && (
              <div className="sum">
                <b>{lock.codeDisplay}</b>
                <span>practice door code</span>
              </div>
            )}
          </div>
          {now ? (
            <dl className="case-facts">
              <div>
                <dt>Guest link</dt>
                <dd>{opened(now)}</dd>
              </div>
              <div>
                <dt>Made for</dt>
                <dd>{now.issuedToEmail ?? now.issuedToPhone ?? "No email or phone"}</dd>
              </div>
              <div>
                <dt>Entry code</dt>
                <dd>{codeState ? codeState.label : "Not asked yet"}</dd>
              </div>
              <div>
                <dt>Works until</dt>
                <dd>{stayMoment(now.expiresAt)}</dd>
              </div>
            </dl>
          ) : (
            <p className="case-text">With a personal link the guest opens the villa guide, the chat, the services and the door code. There is no link for this stay yet.</p>
          )}
          {canManage && (
            <div className="acts">
              {now ? (
                <>
                  <EntryCodeButton id={now.id} />
                  <RevokeTokenButton id={now.id} />
                </>
              ) : (
                <MakeLinkButton bookingId={id} email={guest?.email} phone={guest?.phone} />
              )}
            </div>
          )}
        </div>
      </section>
      <WorkCard title="Services" count={orders.length || undefined}>
        {orders.length === 0 ? <p className="case-none">The guest has not ordered anything yet.</p> : <OrderRows orders={orders} photos={photos} names={new Map()} />}
      </WorkCard>
      {lock && (
        <WorkCard title="Door code" note="Only for practice, no lock is connected">
          <dl className="case-facts">
            <div>
              <dt>From</dt>
              <dd>{stayMoment(lock.validFrom)}</dd>
            </div>
            <div>
              <dt>Until</dt>
              <dd>{stayMoment(lock.validUntil)}</dd>
            </div>
            <div>
              <dt>The guest sees it</dt>
              <dd>From the day of arrival, after check-in is approved and the villa is ready</dd>
            </div>
          </dl>
        </WorkCard>
      )}
      {earlier.length > 0 && (
        <WorkCard title="Earlier links" count={earlier.length}>
          <ul className="stays runs">
            {earlier.map((t) => (
              <li key={t.id}>
                <div className="who">
                  <Link href={`/dashboard/guest-stays/tokens/${t.id}`}>{t.issuedToEmail ?? t.issuedToPhone ?? "Without email or phone"}</Link>
                </div>
                <div className="said">{opened(t)}</div>
                <StateDot tone={linkState(t).tone}>{linkState(t).label}</StateDot>
                <span className="at">{stayDay((t.revokedAt ?? t.expiresAt).slice(0, 10))}</span>
              </li>
            ))}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
