import { Card } from "@/components/dashboard/primitives";
import { TableEmpty } from "@/components/ui/table-empty";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listCoupons, villaChoices } from "@/features/booking-site/admin-queries";
import { formatDay, formatMoney } from "@/features/booking-site/pure";
import { safeQuery } from "@/lib/development/safe-query";
import { CouponModalButton, CouponSwitch } from "../_site-forms";
import { SiteForbidden, SiteHeader } from "../_site-nav";

export const metadata = { title: "Coupons" };
export const dynamic = "force-dynamic";

const range = (from: string | null, to: string | null) =>
  from || to ? `${from ? formatDay(from, "en") : "any time"} to ${to ? formatDay(to, "en") : "any time"}` : "any time";

export default async function CouponsPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "direct_booking.manage")) return <SiteForbidden />;
  const org = await requireOrgId();
  const [coupons, villas] = await Promise.all([safeQuery("site.coupons", listCoupons(org), null), safeQuery("site.villas", villaChoices(org), [])]);
  const currencies = [...new Set([...villas.flatMap((v) => (v.currency ? [v.currency] : [])), "IDR", "USD"])];
  const nameOf = new Map(villas.map((v) => [v.id, v.name]));

  return (
    <>
      <SiteHeader
        on="coupons"
        title="Coupons"
        sub="Discount codes a guest types on your site. A use is counted while the dates are held and after booking; a cancelled or expired hold gives it back."
        actions={<CouponModalButton villas={villas.map((v) => ({ id: v.id, name: v.name }))} currencies={currencies} />}
      />
      {!coupons ? (
        <p role="alert" className="text-sm text-danger">
          Coupons could not be read. Reload the page to try again.
        </p>
      ) : (
        <Card padding="none" overflowHidden>
          <div className="relative overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Discount</th>
                  <th scope="col">Conditions</th>
                  <th scope="col" className="num">Used</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {coupons.length === 0 ? (
                  <TableEmpty colSpan={5}>No coupons yet. Create one and send the code to your guests.</TableEmpty>
                ) : (
                  coupons.map((c) => (
                    <tr key={c.id}>
                      <td className="mono break-all">
                        {c.code}
                        {!c.active && <span className="block text-xs text-ink-3">switched off</span>}
                      </td>
                      <td>{c.kind === "percent" ? `${c.percent}%` : formatMoney(c.amountMinor ?? 0n, c.currency ?? "")}</td>
                      <td className="text-xs text-ink-3">
                        <div>Use: {range(c.validFrom, c.validUntil)}</div>
                        <div>Nights: {range(c.stayFrom, c.stayTo)}</div>
                        {c.minNights > 1 && <div>At least {c.minNights} nights</div>}
                        <div>{c.villaIds.length === 0 ? "All villas" : c.villaIds.map((id) => nameOf.get(id) ?? "removed villa").join(", ")}</div>
                      </td>
                      <td className="num mono">
                        {c.uses}
                        {c.maxUses ? ` of ${c.maxUses}` : ""}
                      </td>
                      <td>
                        <CouponSwitch id={c.id} active={c.active} />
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
