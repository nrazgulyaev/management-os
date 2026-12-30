import { redirect } from "next/navigation";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { NavCard } from "@/components/investor-portal/home-v3/sections";
import { CardHead, DateTile } from "@/components/portal/portal-blocks";
import { getCurrentInvestorContext } from "@/features/investor-portal/investor-context";
import { lastChangePct, usdShort } from "@/features/investor-portal/investor-home-math";
import { getNavSeries } from "@/features/investor-portal/investor-portal-queries";
import { showDate } from "@/lib/display";

export const metadata = { title: "NAV history" };
export const dynamic = "force-dynamic";

export default async function NavPage() {
  const ctx = await getCurrentInvestorContext();
  if (!ctx) redirect("/no-product-access?from=investor-portal");
  const series = await getNavSeries(ctx.investorId).catch(() => []);
  const values = series.map((p) => p.totalNavUsdMinor);

  return (
    <div className="flex flex-col gap-5">
      <PortalHeading
        title="Value of your share"
        lead="Net asset value at the end of each quarter, by the size of your commitment in each project."
      />
      <NavCard nav={series} navShare={values[values.length - 1] ?? 0n} changePct={lastChangePct(values)} />
      {series.length > 0 && (
        <section className="soft-card">
          <CardHead title={<>Quarter by <em>quarter</em></>} note="The newest first" />
          <ul className="soft-list pairs">
            {series
              .map((p, i) => ({ ...p, change: lastChangePct(values.slice(0, i + 1)) }))
              .reverse()
              .map((p) => (
                <li key={p.quarterEndDate}>
                  <DateTile iso={p.quarterEndDate} />
                  <span className="desk-main">
                    <span className="desk-title">{p.quarterLabel}</span>
                    <span className="desk-note">
                      {p.change === null ? `Valued on ${showDate(p.quarterEndDate)}` : `${p.change >= 0 ? "Up" : "Down"} ${Math.abs(p.change).toFixed(1)}% on the quarter before`}
                    </span>
                  </span>
                  <span className="desk-sum">{usdShort(p.totalNavUsdMinor)}</span>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
