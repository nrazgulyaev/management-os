import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getMyCommitments } from "@/lib/investor-portal/queries";
import { listMyEsignRequests } from "@/lib/investor-portal/esign";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import {
  PortalBadge,
  PortalEmpty,
  PortalPageHeader,
  PortalTableCard,
  PortalTh,
} from "@/components/investor-portal/portal-primitives";
import {
  COMMITMENT_STATUS_LABEL,
  formatCurrencyMinor,
  formatUsdMinor,
} from "@/lib/development/constants/investor-constants";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `My commitments · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function CommitmentsPage() {
  const brandName = (await getViewerOrgBranding()).displayName;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const commitments = await getMyCommitments();
  const pendingSignatures = (await listMyEsignRequests(session.investorId)).filter((e) => e.actionable);

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle={strings.navCommitments}
    >
      <PortalPageHeader
        eyebrow="Commitments"
        title={strings.navCommitments}
        sub={`${commitments.length} commitment${commitments.length === 1 ? "" : "s"} across all projects`}
      />

      {pendingSignatures.length > 0 && (
        <div className="mb-4 rounded-lg border border-line-soft bg-surface p-4">
          <div className="text-sm font-semibold text-ink">
            {pendingSignatures.length} document{pendingSignatures.length === 1 ? "" : "s"} waiting for your signature
          </div>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {pendingSignatures.map((e) => (
              <li key={e.id}>
                <Link href={`/investor-portal/esign/${e.id}`} className="font-semibold text-amber-deep hover:underline">
                  {e.documentTitle}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {commitments.length === 0 ? (
        <PortalEmpty
          title={strings.dashNoCommitments}
          body={`Once ${brandName} attaches a capital commitment to your account, it will appear here with drawn-percent + wallet position + status.`}
        />
      ) : (
        <PortalTableCard>
          <thead>
            <tr>
              <PortalTh>Code</PortalTh>
              <PortalTh>{strings.project}</PortalTh>
              <PortalTh align="right">Committed</PortalTh>
              <PortalTh align="right">Paid in</PortalTh>
              <PortalTh align="right">In wallet</PortalTh>
              <PortalTh align="right">Profit %</PortalTh>
              <PortalTh>{strings.status}</PortalTh>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft text-[13.5px] text-ink-2">
            {commitments.map((c) => (
              <tr key={c.id} className="transition-colors hover:bg-bg-3">
                <td className="px-4 py-3.5 font-mono text-xs text-ink">
                  <Link
                    href={`/investor-portal/commitments/${c.id}`}
                    className="hover:underline"
                  >
                    {c.commitmentCode}
                  </Link>
                </td>
                <td className="px-4 py-3.5">
                  {c.projectName ?? (
                    <span className="text-ink-3">Multi-project</span>
                  )}
                </td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                  {formatCurrencyMinor(
                    BigInt(c.committedAmountMinor),
                    c.committedCurrency,
                  )}
                  {c.committedCurrency !== "USD" && (
                    <div className="text-[12px] text-ink-4">
                      ≈ {formatUsdMinor(BigInt(c.committedAmountUsdMinor))}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                  {formatUsdMinor(BigInt(c.drawnUsdMinor))}
                  <div className="text-[12px] text-ink-4">
                    {c.drawnPercent.toFixed(1)}%
                  </div>
                </td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                  {formatUsdMinor(BigInt(c.walletAvailableUsdMinor))}
                </td>
                <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                  {Number(c.profitSharePercent).toFixed(1)}%
                </td>
                <td className="px-4 py-3.5">
                  <PortalBadge
                    tone={
                      c.status === "active"
                        ? "success"
                        : c.status === "closed"
                          ? "neutral"
                          : c.status === "fully_called"
                            ? "info"
                            : "warning"
                    }
                  >
                    {COMMITMENT_STATUS_LABEL[c.status]}
                  </PortalBadge>
                </td>
              </tr>
            ))}
          </tbody>
        </PortalTableCard>
      )}
    </PortalShell>
  );
}
