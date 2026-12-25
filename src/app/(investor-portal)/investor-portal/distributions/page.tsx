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
import { CardHead, DateTile, SplitBar } from "@/components/portal/portal-blocks";
import { usdShort } from "@/features/investor-portal/investor-home-math";
import { DISTRIBUTION_STATUS_LABEL, DISTRIBUTION_TYPE_LABEL, formatUsdMinor } from "@/lib/development/constants/investor-constants";
import { showDate } from "@/lib/display";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Distributions · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

const sum = <T,>(list: T[], pick: (d: T) => string) => list.reduce((s, d) => s + BigInt(pick(d)), 0n);

export default async function PortalDistributionsPage() {
  const brandName = (await getViewerOrgBranding()).displayName;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const list = await getMyDistributions();

  // The investor's own part, and only what has been paid counts as received.
  const paid = list.filter((d) => d.status === "completed");
  const ahead = list.filter((d) => d.status === "declared" || d.status === "executing");
  const received = sum(paid, (d) => d.myTotalUsdMinor);
  const capital = sum(paid, (d) => d.myCapitalReturnUsdMinor);
  const profit = sum(paid, (d) => d.myProfitUsdMinor);
  const announced = sum(ahead, (d) => d.myTotalUsdMinor);

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle={strings.navDistributions}
    >
      <div className="flex flex-col gap-5">
        <PortalHeading photo="villa-hillside" title={strings.navDistributions} lead="Your own part of every payout from the projects you invested in.">
          <GlassStat label="Received" value={usdShort(received)} sub={`${paid.length} ${paid.length === 1 ? "payout" : "payouts"}`} />
          {ahead.length > 0 && <GlassStat label="On its way" value={usdShort(announced)} sub={`next on ${showDate(ahead.map((d) => d.effectiveDate).sort()[0]!)}`} />}
        </PortalHeading>

        {list.length === 0 ? (
          <section className="soft-card">
            <p className="empty-note">
              No payouts yet. When {brandName} declares one for a project you invested in, it appears here with the capital and the profit shown apart.
            </p>
          </section>
        ) : (
          <>
            {paid.length > 0 && (
              <section className="soft-card">
                <SplitBar
                  title="What you received consists of"
                  total={usdShort(received)}
                  parts={[
                    { label: "Profit", display: formatUsdMinor(profit), value: Number(profit), tone: "main" },
                    { label: "Your capital returned", display: formatUsdMinor(capital), value: Number(capital), tone: "second" },
                  ]}
                />
              </section>
            )}
            <section className="soft-card">
              <CardHead title={<>Every <em>payout</em></>} note="The newest first" />
              <ul className="soft-list">
                {list.map((d) => (
                  <li key={d.id}>
                    <Link href={`/investor-portal/distributions/${d.id}`}>
                      <DateTile iso={d.effectiveDate} />
                      <span className="desk-main">
                        <span className="desk-title">{d.projectName ?? "All projects"}</span>
                        <span className="desk-note">
                          {DISTRIBUTION_TYPE_LABEL[d.distributionType]}, payout {d.distributionNumber}, {showDate(d.effectiveDate)}
                        </span>
                      </span>
                      {d.status !== "completed" && <span className="desk-state">{DISTRIBUTION_STATUS_LABEL[d.status]}</span>}
                      <span className="desk-sum">{formatUsdMinor(BigInt(d.myTotalUsdMinor))}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </PortalShell>
  );
}
