import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import { Badge } from "@/components/ui/badge";
import { TableEmpty } from "@/components/ui/table-empty";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { baliDate } from "@/features/availability/villa-availability";
import { listOffers, siteOf, villaChoices } from "@/features/booking-site/admin-queries";
import { formatDay, formatMoney } from "@/features/booking-site/pure";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { CopyLink, OfferModalButton, RevokeOffer } from "../_site-forms";
import { SiteForbidden, SiteHeader } from "../_site-nav";

export const metadata = { title: "Personal offers" };
export const dynamic = "force-dynamic";

const STATE = { open: ["Open", "info"], used: ["Booked", "success"], expired: ["Ended", "neutral"], revoked: ["Withdrawn", "neutral"] } as const;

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
  const priced = villas.flatMap((v) => (v.currency ? [{ id: v.id, name: v.name, note: v.currency }] : []));

  return (
    <>
      <SiteHeader
        on="offers"
        title="Personal offers"
        sub="A villa, dates and your price behind a link. The guest opens it, sees the stay and books. The link stops working after its last day."
        actions={site && priced.length > 0 ? <OfferModalButton villas={priced} today={baliDate()} /> : undefined}
      />
      {(!site || !tools.bookingSite) && (
        <p className="mb-3 text-sm">
          {site ? "The site is off, so offer links do not open for guests yet. " : "Offers live on your booking site, which is not set up yet. "}
          <Link href="/dashboard/direct-bookings/site" className="underline">
            Booking site settings
          </Link>
        </p>
      )}
      {!offers ? (
        <p role="alert" className="text-sm text-danger">
          Offers could not be read. Reload the page to try again.
        </p>
      ) : (
        <Card padding="none" overflowHidden>
          <div className="relative overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Villa and dates</th>
                  <th scope="col" className="num">Price</th>
                  <th scope="col">Last day</th>
                  <th scope="col">State</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {offers.length === 0 ? (
                  <TableEmpty colSpan={5}>No offers yet.</TableEmpty>
                ) : (
                  offers.map((o) => (
                    <tr key={o.id}>
                      <td className="break-words">
                        {o.villa}
                        <span className="block text-xs text-ink-3">
                          {formatDay(o.checkIn, "en")} to {formatDay(o.checkOut, "en")}
                        </span>
                      </td>
                      <td className="num mono">{formatMoney(o.priceMinor, o.currency)}</td>
                      <td>{formatDay(o.expiresOn, "en")}</td>
                      <td>
                        <Badge tone={STATE[o.state as keyof typeof STATE][1]}>{STATE[o.state as keyof typeof STATE][0]}</Badge>
                      </td>
                      <td>
                        {o.state === "open" && (
                          <div className="flex flex-wrap items-center gap-2">
                            {o.path && <CopyLink path={o.path} />}
                            <RevokeOffer id={o.id} />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
