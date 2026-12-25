import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { paymentRules, siteOf, villaChoices } from "@/features/booking-site/admin-queries";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { PaymentRulesForm, SiteSettingsForm } from "../_site-forms";
import { SiteForbidden, SiteHeader } from "../_site-nav";

export const metadata = { title: "Booking site" };
export const dynamic = "force-dynamic";

const Failed = ({ what }: { what: string }) => (
  <p role="alert" className="m-0 text-sm text-danger">
    {what} could not be read. Reload the page to try again.
  </p>
);

export default async function BookingSiteSettingsPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.manage")) return <SiteForbidden />;
  const org = await requireOrgId();
  const [tools, site, villas, rules] = await Promise.all([
    safeQuery("site.tools", getWorkTools(org), NO_TOOLS),
    safeQuery("site.settings", siteOf(org), undefined),
    safeQuery("site.villas", villaChoices(org), null),
    safeQuery("site.payments", paymentRules(org), null),
  ]);
  const canSwitch = hasPermission(ctx, "channels.write");
  const options = (villas ?? []).map((v) => ({
    id: v.id,
    name: v.name,
    note: [v.currency ? null : "no price rules yet", v.photos === 0 ? "no photo" : null].filter(Boolean).join(", "),
  }));

  return (
    <>
      <SiteHeader
        on="site"
        title="Booking site"
        sub="Your own pages where a guest searches dates, sees the full price and books. Prices and free dates are the same as the direct channel."
        actions={
          <>
            {site && (
              <Link href={`/book/${site.slug}`} className="btn btn-secondary btn-sm" target="_blank">
                {tools.bookingSite ? "Open site" : "Preview"}
              </Link>
            )}
            {site && canSwitch && <ToolSwitch tool="bookingSite" on={tools.bookingSite} label={tools.bookingSite ? "Switch site off" : "Switch site on"} />}
          </>
        }
      />
      <p className="mb-4 text-sm">
        {!site
          ? "Save the settings below to create the site. It stays off until you switch it on."
          : tools.bookingSite
            ? `The site is on at /book/${site.slug}. ${site.indexing ? "Search engines may show it." : "Search engines are asked not to show it."}`
            : "The site is off: only you can see it, and nobody can book. Offer links do not work while it is off."}
        {site && !canSwitch && " A director or operations manager can switch it on or off."}
      </p>

      <Card padding="default" className="mb-4">
        <h3 className="mt-0">Site settings</h3>
        {site === undefined || !villas ? (
          <Failed what="The settings" />
        ) : (
          <SiteSettingsForm
            villas={options}
            values={site ?? { slug: "", title: "", intro: {}, defaultLanguage: "en", contactEmail: null, contactPhone: null, contactWhatsapp: null, indexing: false, villaIds: [], balanceDueDays: null }}
          />
        )}
      </Card>

      <Card padding="default">
        <h3 className="mt-0">Online payment</h3>
        {!rules ? (
          <Failed what="The payment rules" />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-sm">
              {rules.account
                ? tools.onlinePayments
                  ? `Guests pay online through ${rules.account.name} (${rules.account.mode === "live" ? "live" : "test mode: no real money"}). A paid stay confirms itself.`
                  : `Your payment account ${rules.account.name} passed its test. Switch online payment on when you are ready.`
                : "Connect and test the payment account first. Until then a guest sends a request and your team answers."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/dashboard/payments/providers" className="btn btn-secondary btn-sm">
                Payment providers
              </Link>
              {canSwitch && (rules.account || tools.onlinePayments) && (
                <ToolSwitch tool="onlinePayments" on={tools.onlinePayments} label={tools.onlinePayments ? "Switch online payment off" : "Switch online payment on"} />
              )}
            </div>
            {hasPermission(ctx, "payments.manage") ? <PaymentRulesForm values={rules} /> : <p className="m-0 text-sm text-ink-3">A director or finance manager sets how much a guest pays.</p>}
          </div>
        )}
      </Card>
    </>
  );
}
