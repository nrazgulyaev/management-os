import { redirect } from "next/navigation";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { NavCard } from "@/components/investor-portal/home-v3/sections";
import { CardHead, DateTile } from "@/components/portal/portal-blocks";
import { getCurrentInvestorContext } from "@/features/investor-portal/investor-context";
import { lastChangePct, splitPayouts, usdShort } from "@/features/investor-portal/investor-home-math";
import {
  getConstructionProgress,
  getInvestorDistributions,
  getInvestorQuarterNarrative,
  getNavSeries,
} from "@/features/investor-portal/investor-portal-queries";
import { humanize, showDate } from "@/lib/display";
import { appYear } from "@/lib/timezone";

export const metadata = { title: "Quarter report" };
export const dynamic = "force-dynamic";

export default async function QuarterBriefPage() {
  const ctx = await getCurrentInvestorContext();
  if (!ctx) redirect("/no-product-access?from=investor-portal");
  const [nav, dists, narrative, sites] = await Promise.all([
    getNavSeries(ctx.investorId).catch(() => []),
    getInvestorDistributions(ctx.investorId).catch(() => []),
    getInvestorQuarterNarrative(ctx.investorId).catch(() => null),
    getConstructionProgress(ctx.investorId).catch(() => []),
  ]);
  const latest = nav[nav.length - 1];
  const change = lastChangePct(nav.map((p) => p.totalNavUsdMinor));
  const year = appYear();
  const { received, receivedThisYear } = splitPayouts(dists, year);
  const thisYear = received.filter((d) => d.effectiveDate.startsWith(String(year)));

  return (
    <div className="flex flex-col gap-5">
      <PortalHeading
        photo="villa-hillside"
        photoUrl={sites.find((s) => s.photoUrl)?.photoUrl}
        title={latest ? `Quarter report, ${latest.quarterLabel}` : "Quarter report"}
        lead={
          latest
            ? `The quarter that ended on ${showDate(latest.quarterEndDate)}.`
            : "The first report appears here after the first quarterly valuation."
        }
      >
        {latest && <GlassStat label="Your share is worth" value={usdShort(latest.totalNavUsdMinor)} />}
        {change !== null && <GlassStat label="Against the quarter before" value={`${change >= 0 ? "+" : "−"}${Math.abs(change).toFixed(1)}%`} />}
        <GlassStat label={`Received in ${year}`} value={usdShort(receivedThisYear)} />
      </PortalHeading>

      {narrative && narrative.notes.length > 0 && (
        <div className="villa-grid">
          {narrative.notes.map((n, i) => (
            <article key={i} className="soft-card quarter-note">
              {n.projectName && <h2>{n.projectName}</h2>}
              <p>{n.note}</p>
            </article>
          ))}
        </div>
      )}

      {nav.length > 0 && (
        <NavCard nav={nav} navShare={latest?.totalNavUsdMinor ?? 0n} changePct={change} href="/investor-portal/nav" />
      )}

      <section className="soft-card">
        <CardHead title={<>Payouts in <em>{year}</em></>} note="Money you have already received this year" href="/investor-portal/distributions" link="All payouts" />
        {thisYear.length === 0 ? (
          <p className="empty-note">No payouts yet this year.</p>
        ) : (
          <ul className="soft-list">
            {thisYear.map((d) => (
              <li key={d.distributionId}>
                <DateTile iso={d.effectiveDate} />
                <span className="desk-main">
                  <span className="desk-title">{d.projectName ?? "All projects"}</span>
                  <span className="desk-note">{humanize(d.distributionType)}, {showDate(d.effectiveDate)}</span>
                </span>
                <span className="desk-sum">+{usdShort(d.shareUsdMinor)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
