import Link from "next/link";
import { notFound } from "next/navigation";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { EntryCodeButton } from "@/components/guest-stays/link-buttons";
import { RevokeTokenButton } from "@/components/guest-stays/revoke-token-button";
import { CODE_STATE, CODE_WAY, guestOf, linkState, opened, stayOf } from "@/components/guest-stays/words";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getGuestStayTokenById } from "@/features/guest-stays/services";
import { listVerificationsForToken } from "@/features/guest-stays/verification";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { stayMoment } from "@/lib/stay-dates";

export const metadata = { title: "Guest link" };
export const dynamic = "force-dynamic";

export default async function GuestLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const t = await getGuestStayTokenById(id);
  if (!t) notFound();
  const [ctx, codes, photos] = await Promise.all([getCurrentUserContext(), listVerificationsForToken(t.id), getVillaHeroUrls(t.villaId ? [t.villaId] : []).catch(() => ({}) as Record<string, string>)]);
  const canManage = hasPermission(ctx, "guest_stay.token.manage") && t.works;
  const state = linkState(t);
  const photo = t.villaId ? photos[t.villaId] : undefined;

  return (
    <div className="work case-page">
      <nav className="case-crumb" aria-label="Where you are">
        <Link href="/dashboard/guest-stays">Guest links</Link>
        <span>{guestOf(t)}</span>
      </nav>
      <section className="case">
        {photo && <div className="shot" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }} aria-hidden />}
        <div className="body">
          <div className="top">
            <div>
              <h1>{guestOf(t)}</h1>
              <p>
                <StateDot tone={state.tone}>{state.label}</StateDot>
                <span>{stayOf(t)}</span>
              </p>
            </div>
            <div className="sum">
              <b>{t.accessCount.toLocaleString("en-US")}</b>
              <span>{t.accessCount === 1 ? "time opened" : "times opened"}</span>
            </div>
          </div>
          <dl className="case-facts">
            <div>
              <dt>Made for</dt>
              <dd>{t.issuedToEmail ?? t.issuedToPhone ?? "No email or phone"}</dd>
            </div>
            <div>
              <dt>Last opened</dt>
              <dd>{t.lastAccessedAt ? stayMoment(t.lastAccessedAt) : "Never"}</dd>
            </div>
            <div>
              <dt>{t.revokedAt ? "Cancelled" : t.works ? "Works until" : "Ended"}</dt>
              <dd>{stayMoment(t.revokedAt ?? t.expiresAt)}</dd>
            </div>
            <div>
              <dt>Made</dt>
              <dd>{stayMoment(t.createdAt)}</dd>
            </div>
            {t.revokeReason && (
              <div>
                <dt>Reason</dt>
                <dd>{t.revokeReason}</dd>
              </div>
            )}
          </dl>
          <div className="acts">
            <Link className="btn btn-accent" href={`/dashboard/bookings/${t.bookingId}/guest-stay`}>
              Open the stay
            </Link>
            {canManage && <EntryCodeButton id={t.id} />}
            {canManage && <RevokeTokenButton id={t.id} />}
          </div>
        </div>
      </section>
      <WorkCard title="Entry codes" count={codes.length || undefined} note={t.works && !t.issuedToEmail && !t.issuedToPhone ? "There is no email or phone, so give the code in person" : undefined}>
        {codes.length === 0 ? (
          <p className="case-none">{opened(t)}. The first code goes out when the guest opens the link.</p>
        ) : (
          <ul className="stays runs">
            {codes.map((v) => {
              const s = CODE_STATE[v.status === "pending" && v.expiresAt < new Date() ? "expired" : v.status] ?? CODE_STATE.expired!;
              return (
                <li key={v.id}>
                  <div className="who">
                    <b>{CODE_WAY[v.channel] ?? "Another way"}</b>
                    <small>{v.recipientMasked}</small>
                  </div>
                  <div className="said">{v.attempts === 0 ? "No wrong tries" : `${v.attempts} of ${v.maxAttempts} tries used`}</div>
                  <StateDot tone={s.tone}>{s.label}</StateDot>
                  <span className="at">{stayMoment(v.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
