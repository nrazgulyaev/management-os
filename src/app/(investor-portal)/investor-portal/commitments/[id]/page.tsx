import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getInvestorSession } from "@/lib/investor-portal/session";
import {
  getMyCommitment,
  getMyDrawdowns,
  getMyIRR,
  getMyWallet,
} from "@/lib/investor-portal/queries";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import { getKycOverview, listInvestorSignatures } from "@/lib/investor-kyc/core";
import { listMyEsignRequests } from "@/lib/investor-portal/esign";
import { INVESTOR_ESIGN_CONSENT_TEXT } from "@/lib/esign/agreement";
import { SignCommitmentForm } from "./_sign-form";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import {
  PortalBadge,
  PortalCard,
  PortalDetailHeader,
  PortalKpi,
  PortalSectionTitle,
  PortalTableCard,
  PortalTh,
} from "@/components/investor-portal/portal-primitives";
import {
  DRAWDOWN_STATUS_LABEL,
  WALLET_TX_TYPE_LABEL,
  formatCurrencyMinor,
  formatUsdMinor,
} from "@/lib/development/constants/investor-constants";
import { APP_TIME_ZONE } from "@/lib/timezone";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Commitment · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function CommitmentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const brandName = (await getViewerOrgBranding()).displayName;
  const { id } = await params;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);

  const commitment = await getMyCommitment(id);
  if (!commitment) notFound();

  const db = requireDb();
  const [invRow] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, session.investorId))
    .limit(1);
  if (!invRow) notFound();
  const [kyc, signatures] = await Promise.all([
    getKycOverview(db, invRow.organizationId, session.investorId),
    listInvestorSignatures(db, invRow.organizationId, session.investorId, id),
  ]);
  const signature = signatures[0] ?? null;
  // A verified (one-time-code) signing request sent by the operator for THIS commitment.
  const pendingRequest =
    (await listMyEsignRequests(session.investorId)).find((e) => e.commitmentId === id && e.actionable) ?? null;
  const kycCleared = kyc?.kycStatus === "approved" || Boolean(kyc?.override);

  const [drawdowns, walletBundle, irr] = await Promise.all([
    getMyDrawdowns(id),
    getMyWallet(id),
    getMyIRR(id),
  ]);

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle={strings.navCommitments}
    >
      <PortalDetailHeader
        backHref="/investor-portal/commitments"
        backLabel={strings.navCommitments}
        title={commitment.projectName ?? "Multi-project commitment"}
        sub={
          <span className="font-mono text-ink-3">
            {commitment.commitmentCode}
          </span>
        }
        badge={
          <PortalBadge
            tone={
              commitment.status === "active"
                ? "success"
                : commitment.status === "closed"
                  ? "neutral"
                  : commitment.status === "fully_called"
                    ? "info"
                    : "warning"
            }
          >
            {commitment.status.replace(/_/g, " ")}
          </PortalBadge>
        }
      />

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <PortalKpi
          label="Committed"
          value={formatCurrencyMinor(
            BigInt(commitment.committedAmountMinor),
            commitment.committedCurrency,
          )}
          hint={`≈ ${formatUsdMinor(BigInt(commitment.committedAmountUsdMinor))}`}
        />
        <PortalKpi
          label="Profit share"
          value={`${Number(commitment.profitSharePercent).toFixed(2)}%`}
          hint={`Priority ${commitment.capitalReturnPriority}`}
        />
        <PortalKpi
          label="Drawn"
          value={formatUsdMinor(BigInt(commitment.drawnUsdMinor))}
          hint={`${commitment.drawnPercent.toFixed(1)}% of committed`}
        />
        <PortalKpi
          label="In wallet"
          value={formatUsdMinor(BigInt(commitment.walletAvailableUsdMinor))}
          hint={
            irr.irrAnnualized !== null
              ? `IRR ${(irr.irrAnnualized * 100).toFixed(1)}%`
              : "IRR pending"
          }
        />
      </section>

      <section className="mt-5">
        <PortalCard>
          <PortalSectionTitle
            title="Subscription agreement — electronic signature"
            action={
              <PortalBadge tone={signature ? "success" : "warning"}>
                {signature ? "Signed" : "Not signed"}
              </PortalBadge>
            }
          />
          {signature ? (
            <div className="space-y-1 text-sm text-ink-2">
              <p>
                Signed by <strong>{signature.signerName}</strong> on{" "}
                {signature.signedAt.toLocaleString(undefined, { timeZone: APP_TIME_ZONE })} ({signature.method === "esign_envelope" ? "electronic signature with one-time-code verification" : "typed-name electronic signature"}).
              </p>
              <p className="break-all font-mono text-[11px] text-ink-3">
                Agreement hash (SHA-256): {signature.agreementHash}
              </p>
            </div>
          ) : commitment.status !== "active" ? (
            <p className="text-sm text-ink-3">This commitment can no longer be signed.</p>
          ) : pendingRequest ? (
            <p className="text-sm text-ink-2">
              {brandName} sent you this subscription agreement for signature with a one-time-code check.{" "}
              <Link href={`/investor-portal/esign/${pendingRequest.id}`} className="font-semibold text-amber-deep">
                Review and sign →
              </Link>
            </p>
          ) : !kycCleared ? (
            <p className="text-sm text-ink-2">
              Your identity verification must be approved before you can sign.{" "}
              <Link href="/investor-portal/verification" className="font-semibold text-amber-deep">
                Go to verification →
              </Link>
            </p>
          ) : (
            <SignCommitmentForm
              commitmentId={commitment.id}
              consentText={INVESTOR_ESIGN_CONSENT_TEXT}
              summary={[
                { label: "Commitment", value: commitment.commitmentCode },
                {
                  label: "Amount",
                  value: formatCurrencyMinor(
                    BigInt(commitment.committedAmountMinor),
                    commitment.committedCurrency,
                  ),
                },
                {
                  label: "Profit share",
                  value: `${Number(commitment.profitSharePercent).toFixed(2)}%`,
                },
                { label: "Project", value: commitment.projectName ?? "Multi-project" },
                { label: "Investor", value: session.investorLegalName },
              ]}
            />
          )}
        </PortalCard>
      </section>

      <section className="mt-5">
        {drawdowns.length === 0 ? (
          <PortalCard>
            <PortalSectionTitle title="Drawdowns" className="mb-0" />
            <p className="mt-3 text-sm text-ink-3">No drawdowns recorded yet.</p>
          </PortalCard>
        ) : (
          <PortalTableCard title="Drawdowns">
            <thead>
              <tr>
                <PortalTh>#</PortalTh>
                <PortalTh align="right">{strings.amount}</PortalTh>
                <PortalTh align="right">USD</PortalTh>
                <PortalTh>Due</PortalTh>
                <PortalTh>Received</PortalTh>
                <PortalTh>{strings.status}</PortalTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft text-[13.5px] text-ink-2">
              {drawdowns.map((d) => (
                <tr key={d.id} className="transition-colors hover:bg-bg-3">
                  <td className="px-4 py-3.5 font-mono text-xs font-semibold text-ink">
                    #{d.drawdownNumber}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                    {formatCurrencyMinor(BigInt(d.amountMinor), d.currency)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                    {formatUsdMinor(BigInt(d.amountUsdMinor))}
                  </td>
                  <td className="px-4 py-3.5">{d.dueDate}</td>
                  <td className="px-4 py-3.5">
                    {d.receivedAt
                      ? new Date(d.receivedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE })
                      : "—"}
                  </td>
                  <td className="px-4 py-3.5">
                    <PortalBadge
                      tone={
                        d.status === "received"
                          ? "success"
                          : d.status === "overdue"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {DRAWDOWN_STATUS_LABEL[d.status]}
                    </PortalBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </PortalTableCard>
        )}
      </section>

      <section className="mt-5">
        {!walletBundle.wallet ||
        walletBundle.recentTransactions.length === 0 ? (
          <PortalCard>
            <PortalSectionTitle
              title="Wallet activity"
              className="mb-0"
              action={
                <Link
                  href={`/investor-portal/wallet/${commitment.id}`}
                  className="text-[12.5px] font-semibold text-amber-deep"
                >
                  View full ledger →
                </Link>
              }
            />
            <p className="mt-3 text-sm text-ink-3">
              No wallet activity yet — funds will appear once your first
              drawdown is confirmed.
            </p>
          </PortalCard>
        ) : (
          <PortalTableCard
            title="Wallet activity"
            action={
              <Link
                href={`/investor-portal/wallet/${commitment.id}`}
                className="text-[12.5px] font-semibold text-amber-deep"
              >
                View full ledger →
              </Link>
            }
          >
            <thead>
              <tr>
                <PortalTh>When</PortalTh>
                <PortalTh>{strings.type}</PortalTh>
                <PortalTh align="right">{strings.amount} (USD)</PortalTh>
                <PortalTh align="right">After</PortalTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft text-[13.5px] text-ink-2">
              {walletBundle.recentTransactions.map((t) => {
                const amt = BigInt(t.amountUsdMinor);
                return (
                  <tr key={t.id} className="transition-colors hover:bg-bg-3">
                    <td className="px-4 py-3.5 text-xs">
                      {new Date(t.occurredAt).toLocaleString(undefined, { timeZone: APP_TIME_ZONE })}
                    </td>
                    <td className="px-4 py-3.5">
                      {WALLET_TX_TYPE_LABEL[t.transactionType]}
                    </td>
                    <td
                      className={`px-4 py-3.5 text-right font-mono font-semibold tabular-nums ${amt < 0n ? "text-ink-2" : "text-ok"}`}
                    >
                      {amt > 0n
                        ? `+ ${formatUsdMinor(amt)}`
                        : amt < 0n
                          ? `− ${formatUsdMinor(-amt)}`
                          : formatUsdMinor(amt)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-ink-3">
                      {formatUsdMinor(
                        BigInt(t.balanceAvailableAfterUsdMinor),
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </PortalTableCard>
        )}
      </section>
    </PortalShell>
  );
}
