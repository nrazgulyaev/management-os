import Link from "next/link";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { siteOf, villaChoices } from "@/features/booking-site/admin-queries";
import { siteBrand } from "@/features/booking-site/page-helpers";
import { DEFAULT_WIDGET_COLOR } from "@/features/booking-site/pure";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { linkOrigin } from "@/lib/platform-hosts";
import { SiteForbidden, SiteHeader } from "../_site-nav";
import { WidgetSetup } from "./setup";

export const metadata = { title: "Widget for your website" };
export const dynamic = "force-dynamic";

export default async function BookingWidgetPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.manage")) return <SiteForbidden />;
  const org = await requireOrgId();
  const [tools, site, villas] = await Promise.all([
    safeQuery("widget.tools", getWorkTools(org), NO_TOOLS),
    safeQuery("widget.site", siteOf(org), undefined),
    safeQuery("widget.villas", villaChoices(org), []),
  ]);
  const brand = site ? await siteBrand({ ...site, preview: true }) : null;
  const on = Boolean(site) && tools.bookingSite;

  return (
    <div className="work case-page">
      <SiteHeader on="widget" title="Widget for your website" sub="Guests pick dates and book without leaving your own website." />
      {site === undefined ? (
        <p role="alert" className="case-none">
          This could not be loaded. Reload the page.
        </p>
      ) : !site ? (
        <WorkCard title="Set up the booking site first">
          <p className="case-none">The widget shows the villas, prices and free dates of your booking site.</p>
          <div className="set-go">
            <Link href="/dashboard/direct-bookings/site" className="btn btn-primary">
              Set up the booking site
            </Link>
          </div>
        </WorkCard>
      ) : (
        <div className="case-cols">
          <WidgetSetup
            slug={site.slug}
            origin={linkOrigin("subscription")}
            color={(brand?.isCustom && brand.accentHex) || DEFAULT_WIDGET_COLOR}
            villas={villas.filter((v) => site.villaIds.includes(v.id)).map((v) => ({ id: v.id, name: v.name }))}
          />
          <aside className="case-side">
            <section>
              <h2>On your website</h2>
              <StateDot tone={on ? "ok" : "quiet"}>{on ? "On" : "Off"}</StateDot>
              <p>
                {on
                  ? "The widget works on every page where the code stands."
                  : "Guests do not see the widget while the booking site is off. You can put the code on your website now, it appears by itself once the site is on."}
              </p>
              <div className="ways">
                <Link href="/dashboard/direct-bookings/site">Booking site settings</Link>
              </div>
            </section>
            <section>
              <h2>What a guest does</h2>
              <p>
                {tools.onlinePayments
                  ? "Picks dates, sees the full price, leaves details and pays. A paid stay confirms itself."
                  : "Picks dates, sees the full price and sends a request. You have 24 hours to answer, and the dates stay held all that time. Nothing is paid online."}
              </p>
              <div className="ways">
                <Link href="/dashboard/direct-bookings">Requests from guests</Link>
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
