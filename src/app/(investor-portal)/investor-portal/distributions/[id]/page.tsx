import { showDate } from "@/lib/display";
import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getInvestorSession } from "@/lib/investor-portal/session";
import {
  getMyDistributionAllocation,
  getMyDistributions,
} from "@/lib/investor-portal/queries";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import {
  PortalBadge,
  PortalBreakdownRow,
  PortalCard,
  PortalDetailHeader,
  PortalKpi,
  PortalProgress,
  PortalSectionTitle,
} from "@/components/investor-portal/portal-primitives";
import {
  DISTRIBUTION_STATUS_LABEL,
  DISTRIBUTION_TYPE_LABEL,
  formatUsdMinor,
} from "@/lib/development/constants/investor-constants";
import { APP_TIME_ZONE } from "@/lib/timezone";
import {
  loadDistributionBreakdown,
  orgIdOfSessionInvestor,
} from "@/lib/development/server/investor-statements/statement-queries";
import { fmtMinorUsd } from "@/lib/development/server/investor-statements/statement-pure";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Distribution · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function PortalDistributionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);

  const list = await getMyDistributions();
  const distribution = list.find((d) => d.id === id);
  if (!distribution) notFound();
  const myAllocation = await getMyDistributionAllocation(id);
  const orgId = await orgIdOfSessionInvestor(session.investorId);
  const breakdowns = orgId
    ? await loadDistributionBreakdown(orgId, session.investorId, id).catch(() => null)
    : null;

  const allocTotal = myAllocation
    ? BigInt(myAllocation.totalAmountUsdMinor)
    : 0n;
  const capitalReturn = myAllocation
    ? BigInt(myAllocation.capitalReturnAmountUsdMinor)
    : 0n;
  const profit = myAllocation ? BigInt(myAllocation.profitAmountUsdMinor) : 0n;
  const capitalReturnPct =
    allocTotal > 0n ? (Number(capitalReturn) / Number(allocTotal)) * 100 : 0;

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle="Distribution"
    >
      <PortalDetailHeader
        backHref="/investor-portal/distributions"
        backLabel={strings.navDistributions}
        title={`${DISTRIBUTION_TYPE_LABEL[distribution.distributionType]} #${distribution.distributionNumber}`}
        sub={`${distribution.projectName ?? "Company-wide"} · effective ${showDate(distribution.effectiveDate)}`}
        badge={
          <PortalBadge
            tone={distribution.status === "completed" ? "success" : "warning"}
          >
            {DISTRIBUTION_STATUS_LABEL[distribution.status]}
          </PortalBadge>
        }
      />

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <PortalKpi
          label="Total distributed"
          value={formatUsdMinor(BigInt(distribution.totalAmountUsdMinor))}
          hint="across all investors"
        />
        <PortalKpi
          label="My allocation"
          value={myAllocation ? formatUsdMinor(allocTotal) : "—"}
          hint={
            myAllocation
              ? `${Number(myAllocation.profitSharePercentUsed).toFixed(2)}% share`
              : undefined
          }
          tone="amber"
        />
        <PortalKpi
          label="My capital return"
          value={myAllocation ? formatUsdMinor(capitalReturn) : "—"}
        />
        <PortalKpi
          label="My profit share"
          value={myAllocation ? formatUsdMinor(profit) : "—"}
        />
      </section>

      <div className="mt-5 grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
        <PortalCard>
          <PortalSectionTitle title="Allocation breakdown" />
          {myAllocation ? (
            <>
              <div className="mb-4">
                <div className="mb-2 flex items-center justify-between text-[12px]">
                  <span className="text-ink-3">
                    Capital return vs profit split
                  </span>
                  <span className="tnum text-ink-3">
                    {capitalReturnPct.toFixed(0)}% / {(100 - capitalReturnPct).toFixed(0)}%
                  </span>
                </div>
                <PortalProgress percent={capitalReturnPct} tone="steel" />
              </div>
              <PortalBreakdownRow
                label="Return of capital"
                value={formatUsdMinor(capitalReturn)}
              />
              <PortalBreakdownRow
                label="Profit split"
                value={formatUsdMinor(profit)}
              />
              <PortalBreakdownRow
                label="Profit share % used"
                value={`${Number(myAllocation.profitSharePercentUsed).toFixed(2)}%`}
              />
              <PortalBreakdownRow
                label="Outstanding capital at declare"
                value={formatUsdMinor(
                  BigInt(myAllocation.outstandingCapitalAtDeclareUsdMinor),
                )}
              />
              <PortalBreakdownRow
                label="Commitment"
                value={
                  <span className="font-mono text-xs">
                    {myAllocation.commitmentCode}
                  </span>
                }
              />
              <hr className="my-3.5 border-0 border-t border-line-soft" />
              <PortalBreakdownRow
                label="My total allocation"
                value={formatUsdMinor(allocTotal)}
                emphasis
              />
            </>
          ) : (
            <p className="text-sm text-ink-3">
              You did not receive an allocation in this distribution.
            </p>
          )}
        </PortalCard>

        <PortalCard>
          <PortalSectionTitle title="Status" />
          <PortalBreakdownRow
            label="Distribution"
            value={DISTRIBUTION_STATUS_LABEL[distribution.status]}
          />
          <PortalBreakdownRow
            label="Type"
            value={DISTRIBUTION_TYPE_LABEL[distribution.distributionType]}
          />
          <PortalBreakdownRow
            label="Effective date"
            value={distribution.effectiveDate}
          />
          {myAllocation?.executedAt ? (
            <PortalBreakdownRow
              label="Credited to wallet"
              value={new Date(myAllocation.executedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE })}
            />
          ) : null}
          {myAllocation && myAllocation.status === "executed" ? (
            <p className="mt-4 rounded-[10px] border border-line-soft bg-bg-2 px-4 py-3 text-[12.5px] leading-relaxed text-ink-3">
              This allocation was credited to your wallet. You can{" "}
              <Link
                href={`/investor-portal/wallet/${myAllocation.commitmentId}`}
                className="font-semibold text-amber-deep hover:underline"
              >
                view your wallet ledger
              </Link>{" "}
              to see the resulting transaction.
            </p>
          ) : null}
        </PortalCard>
      </div>
      {breakdowns && breakdowns.length > 0 ? (
        <PortalCard>
          <PortalSectionTitle title="How this distribution was calculated" />
          <p className="mb-3 text-[12.5px] text-ink-3">
            Read from the allocation stored when this distribution was declared; nothing is recalculated here. Pool figures are totals across all investors in the distribution.
          </p>
          {breakdowns.map((b) => (
            <div key={b.commitmentCode} className="mb-4">
              <div className="mb-1 font-mono text-xs text-ink-3">Commitment {b.commitmentCode}</div>
              {b.steps.map((st) => (
                <div key={st.step} className="border-b border-line-soft py-2.5">
                  <div className="flex items-baseline justify-between text-[13px]">
                    <span className="font-medium">Step {st.step}: {st.title}</span>
                    <span className="tnum">
                      {fmtMinorUsd(st.mineUsdMinor)}
                      <span className="text-ink-3"> of {fmtMinorUsd(st.poolUsdMinor)}{st.shareBp !== null ? ` (${(st.shareBp / 100).toFixed(2)}%)` : ""}</span>
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] text-ink-3">{st.rule}</p>
                </div>
              ))}
              <PortalBreakdownRow
                label="Your total"
                value={`${fmtMinorUsd(b.mineTotalUsdMinor)}${b.shareOfTotalBp !== null ? ` (${(b.shareOfTotalBp / 100).toFixed(2)}% of ${fmtMinorUsd(b.poolTotalUsdMinor)})` : ""}`}
                emphasis
              />
            </div>
          ))}
        </PortalCard>
      ) : null}
    </PortalShell>
  );
}
