import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getInvestorDashboard, getMyCommitments, getMyDistributions } from "@/lib/investor-portal/queries";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { KycPromptBanner } from "@/components/investor-portal/kyc-prompt-banner";
import { ComingUp } from "@/components/investor-portal/home-v3/sections";
import { CardHead, DateTile, PhotoCard, SplitBar } from "@/components/portal/portal-blocks";
import { COMMITMENT_STATUS_LABEL } from "@/lib/development/constants/investor-constants";
import { splitPayouts, usdShort } from "@/features/investor-portal/investor-home-math";
import {
  getConstructionProgress,
  getInvestorDashboard as getInvestorKpis,
  getInvestorDistributions,
  getUpcomingCalls,
} from "@/features/investor-portal/investor-portal-queries";
import { mapPoolAll } from "@/lib/db/map-pool";
import { showDate } from "@/lib/display";
import { appYear } from "@/lib/timezone";

/**
 * "Your position": what the investor promised, paid in, holds and got back.
 * Every figure is this investor's own; nothing is modelled or forecast here.
 */

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Your position · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

const pctOf = (part: bigint, whole: bigint) => (whole > 0n ? Math.round((Number(part) / Number(whole)) * 100) : 0);

export default async function DashboardPage() {
  const brandName = (await getViewerOrgBranding()).displayName;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");

  const strings = getPortalStrings(session.reportingLanguage);
  const [data, commitments, payouts, kpis, dists, calls, sites] = await mapPoolAll([
    () => getInvestorDashboard(),
    () => getMyCommitments(),
    () => getMyDistributions().catch(() => []),
    () => getInvestorKpis(session.investorId).catch(() => null),
    () => getInvestorDistributions(session.investorId).catch(() => []),
    () => getUpcomingCalls(session.investorId).catch(() => []),
    () => getConstructionProgress(session.investorId).catch(() => []),
  ] as const, 4);

  const committed = BigInt(data.totalCommittedUsdMinor);
  const drawn = BigInt(data.totalDrawnUsdMinor);
  const received = BigInt(data.totalDistributedUsdMinor);
  const inWallet = BigInt(data.totalWalletAvailableUsdMinor);
  const onHold = BigInt(data.totalWalletHoldUsdMinor);
  const nav = kpis?.currentNavExposureUsdMinor ?? 0n;
  const toPay = committed > drawn ? committed - drawn : 0n;

  const paid = payouts.filter((d) => d.status === "completed");
  const capitalBack = paid.reduce((s, d) => s + BigInt(d.myCapitalReturnUsdMinor), 0n);
  const profit = paid.reduce((s, d) => s + BigInt(d.myProfitUsdMinor), 0n);

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle={strings.navDashboard}
    >
      <div className="flex flex-col gap-5">
        <KycPromptBanner investorId={session.investorId} />
        <PortalHeading
          photo="villa-hillside"
          title={strings.welcomeBack(data.legalName)}
          lead={`${data.activeCommitmentCount} of ${data.commitmentCount} commitments are active. Amounts are in US dollars.`}
        >
          <GlassStat label="Worth today" value={nav > 0n ? usdShort(nav) : "Not valued yet"} sub={nav > 0n ? "last quarterly value" : undefined} />
          <GlassStat label="Paid in" value={usdShort(drawn)} sub={`${pctOf(drawn, committed)}% of your commitment`} />
          <GlassStat label="Received back" value={usdShort(received)} sub={drawn > 0n ? `${pctOf(received, drawn)}% of what you paid in` : undefined} />
        </PortalHeading>

        <div className="bento">
          <div className="b8">
            <section className="soft-card">
              <CardHead title={<>Where your money <em>is</em></>} note="What you promised, what you paid in and what came back" href="/investor-portal/capital" link="Full ledger" />
              <div className="splits">
                <SplitBar
                  title="You committed"
                  total={usdShort(committed)}
                  parts={[
                    { label: "Paid in", display: usdShort(drawn), value: Number(drawn), tone: "main" },
                    { label: "Still to pay in", display: usdShort(toPay), value: Number(toPay), tone: "rest" },
                  ]}
                />
                <SplitBar
                  title="You received back"
                  total={usdShort(capitalBack + profit)}
                  parts={[
                    { label: "Profit", display: usdShort(profit), value: Number(profit), tone: "main" },
                    { label: "Your capital returned", display: usdShort(capitalBack), value: Number(capitalBack), tone: "second" },
                  ]}
                />
              </div>
            </section>
          </div>
          <div className="b4">
            <section className="assist-card next-card">
              <p className="kick">In your wallet</p>
              <h2>{usdShort(inWallet)}</h2>
              <p>
                {inWallet > 0n ? "Free to withdraw or to put into another project." : "Payouts land here, ready to withdraw or reinvest."}
                {onHold > 0n ? ` Another ${usdShort(onHold)} is on hold.` : ""}
              </p>
              <div className="foot">
                <Link href="/investor-portal/wallet/withdraw">Withdraw<ArrowUpRight width={16} height={16} aria-hidden /></Link>
                <Link href="/investor-portal/wallet/reinvest">Reinvest</Link>
              </div>
            </section>
          </div>
          <div className="b6"><ComingUp calls={calls} payouts={splitPayouts(dists, appYear()).upcoming} /></div>
          <div className="b6">
            <section className="soft-card">
              <CardHead title={<>Payouts <em>received</em></>} note="Your own part of every payout" href="/investor-portal/distributions" link="All payouts" />
              {paid.length === 0 ? (
                <p className="empty-note">No payouts yet. The first one appears here once it is paid.</p>
              ) : (
                <ul className="soft-list">
                  {paid.slice(0, 5).map((d) => (
                    <li key={d.id}>
                      <Link href={`/investor-portal/distributions/${d.id}`}>
                        <DateTile iso={d.effectiveDate} />
                        <span className="desk-main">
                          <span className="desk-title">{d.projectName ?? "All projects"}</span>
                          <span className="desk-note">{payoutMix(d.myProfitUsdMinor, d.myCapitalReturnUsdMinor)}, {showDate(d.effectiveDate)}</span>
                        </span>
                        <span className="desk-sum">+{usdShort(BigInt(d.myTotalUsdMinor))}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>

        <section className="portal-section">
          <CardHead title={strings.dashActiveCommitments} note="Open one to see its calls and payouts" href="/investor-portal/commitments" link="All commitments" />
          {commitments.length === 0 ? (
            <div className="soft-card">
              <p className="empty-note">{strings.dashNoCommitments} When {brandName} adds one to your account, it appears here.</p>
            </div>
          ) : (
            <div className="villa-grid">
              {commitments.map((c) => (
                <PhotoCard
                  key={c.id}
                  href={`/investor-portal/commitments/${c.id}`}
                  photo={sites.find((s) => s.projectId === c.projectId)?.photoUrl ?? "/os/project-aerial.webp"}
                  badge={COMMITMENT_STATUS_LABEL[c.status]}
                  title={c.projectName ?? "Several projects"}
                  value={usdShort(BigInt(c.committedAmountUsdMinor))}
                  pct={c.drawnPercent}
                  facts={[
                    ["Paid in", `${usdShort(BigInt(c.drawnUsdMinor))}, ${Math.round(c.drawnPercent)}%`],
                    ["Still to pay in", usdShort(BigInt(c.remainingUsdMinor))],
                    ["Your profit share", `${Number(c.profitSharePercent)}%`],
                  ]}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </PortalShell>
  );
}

function payoutMix(profit: string, capital: string): string {
  const p = BigInt(profit);
  const c = BigInt(capital);
  if (p > 0n && c > 0n) return `${usdShort(p)} profit and ${usdShort(c)} capital`;
  return c > 0n ? "Capital returned" : "Profit";
}
