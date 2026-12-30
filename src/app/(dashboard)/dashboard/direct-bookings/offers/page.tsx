import Link from "next/link";
import { StateDot, VillaThumb, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listOffers, siteOf, villaChoices } from "@/features/booking-site/admin-queries";
import { formatDay } from "@/features/booking-site/pure";
import { nightsSaid, sum, type Said } from "@/features/direct-booking/words";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { baliDate, nightsBetween, stayDay } from "@/lib/stay-dates";
import { HOME } from "../_rows";
import { CopyLink, OfferModalButton, RevokeOffer } from "../_site-forms";
import { SiteForbidden, SiteHeader } from "../_site-nav";

export const metadata = { title: "Personal offers" };
export const dynamic = "force-dynamic";

const STATE: Record<string, Said> = {
  open: { label: "Open", tone: "warn" },
  used: { label: "Booked", tone: "ok" },
  expired: { label: "Over", tone: "quiet" },
  revoked: { label: "Withdrawn", tone: "quiet" },
};

export default async function OffersPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.manage")) return <SiteForbidden />;
  const org = await requireOrgId();
  const [offers, villas, site, tools] = await Promise.all([
    safeQuery("site.offers", listOffers(org), null),
    safeQuery("site.villas", villaChoices(org), []),
    safeQuery("site.settings", siteOf(org), null),
    safeQuery("site.tools", getWorkTools(org), NO_TOOLS),
  ]);
  const photos = await getVillaHeroUrls([...new Set((offers ?? []).map((o) => o.villaId))]).catch((): Record<string, string> => ({}));
  const priced = villas.flatMap((v) => (v.currency ? [{ id: v.id, name: v.name, note: v.currency }] : []));
  const add = site && priced.length > 0 ? <OfferModalButton villas={priced} today={baliDate()} /> : undefined;

  return (
    <div className="work">
      <SiteHeader on="offers" title="Personal offers" sub="A villa, dates and your price behind a link for one guest." actions={offers && offers.length > 0 ? add : undefined} />
      {(!site || !tools.bookingSite) && (
        <section className="work-card ask">
          <p className="case-text">{site ? "The booking site is off, so guests cannot open these links yet." : "Offers open on your booking site, and it is not set up yet."}</p>
          <Link href={`${HOME}/site`} className="btn btn-secondary">
            Booking site
          </Link>
        </section>
      )}
      {!offers ? (
        <p role="alert" className="work-card case-none">
          Offers could not be loaded. Reload the page.
        </p>
      ) : offers.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No offers yet" actions={add}>
          {site && priced.length === 0 ? "A villa needs price rules before you can make an offer." : "When you agree a price with a guest, make an offer and send the link. The guest opens it, sees the stay and books."}
        </WorkEmpty>
      ) : (
        <WorkCard title="Offers" count={offers.length}>
          <ul className="stays repairs direct">
            {offers.map((o) => {
              const st = STATE[o.state] ?? { label: o.state, tone: "quiet" as const };
              return (
                <li key={o.id} data-past={o.state === "expired" || o.state === "revoked" || undefined}>
                  <VillaThumb url={photos[o.villaId]} code={o.villa} />
                  <div className="who">
                    <b>{o.villa}</b>
                    <small>
                      {stayDay(o.checkIn)} to {stayDay(o.checkOut)}, {nightsSaid(nightsBetween(o.checkIn, o.checkOut))}
                    </small>
                  </div>
                  <div className="when">
                    <b>{sum(o.priceMinor, o.currency)}</b>
                    <small>Open until {formatDay(o.expiresOn, "en")}</small>
                  </div>
                  <StateDot tone={st.tone}>{st.label}</StateDot>
                  {o.state === "open" && (
                    <div className="menu quiet-acts">
                      {o.path && <CopyLink path={o.path} />}
                      <RevokeOffer id={o.id} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </WorkCard>
      )}
    </div>
  );
}
