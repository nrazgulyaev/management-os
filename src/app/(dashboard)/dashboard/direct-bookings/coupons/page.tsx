import { FigureStrip, WorkCard, WorkEmpty } from "@/components/dashboard/work-page";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listCoupons, villaChoices } from "@/features/booking-site/admin-queries";
import { formatDay, formatMoney } from "@/features/booking-site/pure";
import { safeQuery } from "@/lib/development/safe-query";
import { baliDate } from "@/lib/stay-dates";
import { CouponModalButton, CouponSwitch } from "../_site-forms";
import { SiteForbidden, SiteHeader } from "../_site-nav";

export const metadata = { title: "Coupons" };
export const dynamic = "force-dynamic";

/** "from 1 Jan 2027 until 31 Mar 2027", or null when any day fits. */
const range = (from: string | null, to: string | null) =>
  from || to ? [from && `from ${formatDay(from, "en")}`, to && `until ${formatDay(to, "en")}`].filter(Boolean).join(" ") : null;

export default async function CouponsPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.manage")) return <SiteForbidden />;
  const org = await requireOrgId();
  const [coupons, villas] = await Promise.all([safeQuery("site.coupons", listCoupons(org), null), safeQuery("site.villas", villaChoices(org), [])]);
  const currencies = [...new Set([...villas.flatMap((v) => (v.currency ? [v.currency] : [])), "IDR", "USD"])];
  const nameOf = new Map(villas.map((v) => [v.id, v.name]));
  const today = baliDate();
  const ended = (c: NonNullable<typeof coupons>[number]) => (c.validUntil !== null && c.validUntil < today) || (c.maxUses !== null && c.uses >= c.maxUses);
  const working = (coupons ?? []).filter((c) => c.active && !ended(c)).length;
  const add = <CouponModalButton villas={villas.map((v) => ({ id: v.id, name: v.name }))} currencies={currencies} />;

  return (
    <div className="work">
      <SiteHeader on="coupons" title="Coupons" sub="Codes a guest types on your site to pay less." actions={coupons && coupons.length > 0 ? add : undefined} />
      {!coupons ? (
        <p role="alert" className="work-card case-none">
          Coupons could not be loaded. Reload the page.
        </p>
      ) : coupons.length === 0 ? (
        <WorkEmpty photo="villa-courtyard" title="No coupons yet" actions={add}>
          Make a code and send it to your guests, for example to those who stayed with you before.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Working now", value: working, sub: `${coupons.length} in all` }}
            rest={[
              { label: "Used", value: coupons.reduce((n, c) => n + c.uses, 0), sub: "Held or booked with a code" },
              { label: "Used up or over", value: coupons.filter(ended).length, sub: "Guests cannot use them" },
              { label: "Switched off", value: coupons.filter((c) => !c.active).length, sub: "By your team" },
            ]}
          />
          <WorkCard title="Codes" count={coupons.length} note="A cancelled booking gives its use back.">
            <ul className="stays codes">
              {coupons.map((c) => {
                const use = range(c.validFrom, c.validUntil);
                const nights = range(c.stayFrom, c.stayTo);
                return (
                  <li key={c.id} data-past={!c.active || ended(c) || undefined}>
                    <span className="code-off">{c.kind === "percent" ? `${c.percent}%` : formatMoney(c.amountMinor ?? 0n, c.currency ?? "")}</span>
                    <div className="who">
                      <b>{c.code}</b>
                      <small>{c.villaIds.length === 0 ? "All villas" : c.villaIds.map((id) => nameOf.get(id) ?? "removed villa").join(", ")}</small>
                    </div>
                    <div className="when">
                      <b>{use ? `Works ${use}` : "Works any day"}</b>
                      <small>{[nights && `for nights ${nights}`, c.minNights > 1 && `at least ${c.minNights} nights`].filter(Boolean).join(", ") || "For any nights"}</small>
                    </div>
                    <div className="when">
                      <b>
                        {c.uses}
                        {c.maxUses ? ` of ${c.maxUses}` : ""}
                      </b>
                      <small>{c.maxUses !== null && c.uses >= c.maxUses ? "used up" : c.validUntil !== null && c.validUntil < today ? "it is over" : "used"}</small>
                    </div>
                    <CouponSwitch id={c.id} code={c.code} active={c.active} />
                  </li>
                );
              })}
            </ul>
          </WorkCard>
        </>
      )}
    </div>
  );
}
