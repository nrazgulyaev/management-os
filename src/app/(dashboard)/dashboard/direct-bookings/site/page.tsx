import Link from "next/link";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { StateDot, WorkCard } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { paymentRules, siteOf, villaChoices } from "@/features/booking-site/admin-queries";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { PaymentRulesForm, SiteSettingsForm } from "../_site-forms";
import { SiteForbidden, SiteHeader } from "../_site-nav";

export const metadata = { title: "Booking site" };
export const dynamic = "force-dynamic";

const Failed = () => (
  <p role="alert" className="case-none">
    This could not be loaded. Reload the page.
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
  const on = Boolean(site) && tools.bookingSite;
  const options = (villas ?? []).map((v) => ({
    id: v.id,
    name: v.name,
    note: [v.sameVillas > 1 ? `Pool of ${v.sameVillas} identical villas, sold as one` : null, v.currency ? null : "No price rules yet", v.photos === 0 ? "No photo" : null].filter(Boolean).join(", "),
  }));

  return (
    <div className="work case-page">
      <SiteHeader
        on="site"
        title="Booking site"
        sub="Your own pages where a guest picks dates, sees the full price and books."
        actions={
          site && (
            <>
              <Link href={`/book/${site.slug}`} className="btn btn-secondary" target="_blank">
                {on ? "Open the site" : "Look at it"}
              </Link>
              {canSwitch && <ToolSwitch tool="bookingSite" on={tools.bookingSite} label={tools.bookingSite ? "Switch the site off" : "Switch the site on"} main />}
            </>
          )
        }
      />
      <div className="case-cols">
        <main className="case-stack">
          {site === undefined || !villas ? (
            <WorkCard title="The site">
              <Failed />
            </WorkCard>
          ) : (
            <SiteSettingsForm
              villas={options}
              values={site ?? { slug: "", title: "", intro: {}, defaultLanguage: "en", contactEmail: null, contactPhone: null, contactWhatsapp: null, indexing: false, villaIds: [], balanceDueDays: null }}
            />
          )}
        </main>
        <aside className="case-side">
          <section>
            <h2>The site</h2>
            <StateDot tone={on ? "ok" : "quiet"}>{on ? "On" : site ? "Off" : "Not set up"}</StateDot>
            <p>
              {!site
                ? "Fill in the form and save. The site stays off until you switch it on."
                : on
                  ? site.indexing
                    ? "Guests can book, and search engines may show it."
                    : "Guests with the link can book. Search engines do not show it."
                  : "Only your team can see it. Nobody can book, and personal offers do not open."}
            </p>
            {site && !canSwitch && <p>A director or operations manager can switch it on or off.</p>}
          </section>
          <section>
            <h2>Online payment</h2>
            {!rules ? (
              <Failed />
            ) : (
              <>
                <StateDot tone={tools.onlinePayments ? "ok" : "quiet"}>{tools.onlinePayments ? "On" : "Off"}</StateDot>
                <p>
                  {rules.account
                    ? tools.onlinePayments
                      ? `Guests pay through ${rules.account.name}${rules.account.mode === "live" ? "" : ", in test mode without real money"}. A paid stay confirms itself.`
                      : `${rules.account.name} passed its test. You can switch online payment on.`
                    : "Connect and test a payment account first. Until then a guest sends a request and your team answers."}
                </p>
                <div className="ways">
                  <Link href="/dashboard/payments">Payment accounts</Link>
                </div>
                {canSwitch && (rules.account || tools.onlinePayments) && (
                  <div className="set-go">
                    <ToolSwitch tool="onlinePayments" on={tools.onlinePayments} label={tools.onlinePayments ? "Switch payment off" : "Switch payment on"} />
                  </div>
                )}
              </>
            )}
          </section>
          {rules && (
            <section>
              <h2>Payment rules</h2>
              {hasPermission(ctx, "payments.manage") ? <PaymentRulesForm values={rules} /> : <p>A director or finance manager sets how much a guest pays.</p>}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
