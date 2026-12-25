import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getMyDistributions } from "@/lib/investor-portal/queries";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { CardHead, DateTile, PhotoCard, SplitBar, ValueLine } from "@/components/portal/portal-blocks";
import { splitPayouts, usdShort } from "@/features/investor-portal/investor-home-math";
import { getConstructionProgress, getInvestorDistributions } from "@/features/investor-portal/investor-portal-queries";
import { DISTRIBUTION_STATUS_LABEL, DISTRIBUTION_TYPE_LABEL, formatUsdMinor } from "@/lib/development/constants/investor-constants";
import { showDate } from "@/lib/display";
import { appYear } from "@/lib/timezone";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Distributions · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

const monthYear = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

const sum = <T,>(list: T[], pick: (d: T) => string) => list.reduce((s, d) => s + BigInt(pick(d)), 0n);

export default async function PortalDistributionsPage() {
  const brandName = (await getViewerOrgBranding()).displayName;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const [list, declared, sites] = await Promise.all([
    getMyDistributions(),
    getInvestorDistributions(session.investorId).catch(() => []),
    getConstructionProgress(session.investorId).catch(() => []),
  ]);

  // The investor's own part, and only what has been paid counts as received.
  const paid = list.filter((d) => d.status === "completed");
  const received = sum(paid, (d) => d.myTotalUsdMinor);
  const capital = sum(paid, (d) => d.myCapitalReturnUsdMinor);
  const profit = sum(paid, (d) => d.myProfitUsdMinor);
  // Declared payouts, also those whose split between investors is still an estimate.
  const upcoming = splitPayouts(declared, appYear()).upcoming;
  const next = upcoming[0];
  const nextSite = sites.find((s) => s.projectName === next?.projectName);

  // The running total, one point per payout, starting from nothing.
  const byDate = [...paid].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  let running = 0n;
  const steps = byDate.map((d) => {
    running += BigInt(d.myTotalUsdMinor);
    return { label: monthYear(d.effectiveDate), value: Number(running), display: usdShort(running) };
  });
  const line = steps.length > 0 ? [{ label: "Start", value: 0, display: "$0" }, ...steps].slice(-7) : [];

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle={strings.navDistributions}
    >
      <div className="flex flex-col gap-5">
        <PortalHeading
          photo="villa-hillside"
          title={strings.navDistributions}
          lead="Your own part of every payout from the projects you invested in."
        >
          <GlassStat label="Received" value={usdShort(received)} sub={`${paid.length} ${paid.length === 1 ? "payout" : "payouts"}`} />
          {profit > 0n && <GlassStat label="Profit" value={usdShort(profit)} />}
          {capital > 0n && <GlassStat label="Capital returned" value={usdShort(capital)} />}
        </PortalHeading>

        {list.length === 0 && !next ? (
          <section className="soft-card">
            <p className="empty-note">
              No payouts yet. When {brandName} declares one for a project you invested in, it appears here with the capital and the profit shown apart.
            </p>
          </section>
        ) : (
          <>
            <div className="bento">
              {paid.length > 0 && (
                <div className={next ? "b8" : undefined}>
                  <section className="soft-card">
                    <CardHead title={<>Received so <em>far</em></>} note="The total grows with every payout" />
                    <ValueLine label="Received in total" points={line} />
                    <SplitBar
                      title="What it consists of"
                      total={usdShort(received)}
                      parts={[
                        { label: "Profit", display: usdShort(profit), value: Number(profit), tone: "main" },
                        { label: "Your capital returned", display: usdShort(capital), value: Number(capital), tone: "second" },
                      ]}
                    />
                  </section>
                </div>
              )}
              {next && (
                <div className={paid.length > 0 ? "b4" : undefined}>
                  <PhotoCard
                    href="/investor-portal/dashboard"
                    photo={nextSite?.photoUrl ?? "/os/project-aerial.webp"}
                    badge="Next payout"
                    title={next.projectName ?? "All projects"}
                    value={usdShort(next.shareUsdMinor)}
                    facts={[
                      ["Date", showDate(next.effectiveDate)],
                      ["Your part", next.allocated ? "Fixed" : "Estimate until the split is approved"],
                      ...(upcoming.length > 1 ? [["Declared in all", String(upcoming.length)] as [string, string]] : []),
                    ]}
                  />
                </div>
              )}
            </div>

            {list.length > 0 && (
              <section className="portal-section">
                <CardHead title={<>Every <em>payout</em></>} note="The newest first" />
                <div className="villa-grid">
                  {list.slice(0, 4).map((d) => (
                    <Link key={d.id} href={`/investor-portal/distributions/${d.id}`} className="soft-card payout-card" data-kind={d.distributionType}>
                      <span className="top">
                        <span className="kind">{DISTRIBUTION_TYPE_LABEL[d.distributionType]}</span>
                        <span>{showDate(d.effectiveDate)}</span>
                      </span>
                      <b>{formatUsdMinor(BigInt(d.myTotalUsdMinor)).replace(/\.00$/, "")}</b>
                      <span className="end">
                        <span>{d.projectName ?? "All projects"}</span>
                        <span>{d.status === "completed" ? "Paid" : DISTRIBUTION_STATUS_LABEL[d.status]}</span>
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {list.length > 4 && (
              <section className="soft-card">
                <CardHead title={<>Earlier <em>payouts</em></>} />
                <ul className="soft-list">
                  {list.slice(4).map((d) => (
                    <li key={d.id}>
                      <Link href={`/investor-portal/distributions/${d.id}`}>
                        <DateTile iso={d.effectiveDate} />
                        <span className="desk-main">
                          <span className="desk-title">{d.projectName ?? "All projects"}</span>
                          <span className="desk-note">{DISTRIBUTION_TYPE_LABEL[d.distributionType]}, {showDate(d.effectiveDate)}</span>
                        </span>
                        <span className="desk-sum">{formatUsdMinor(BigInt(d.myTotalUsdMinor))}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </PortalShell>
  );
}
