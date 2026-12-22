import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { PortalCard } from "@/components/investor-portal/portal-primitives";
import { SignerFlow } from "@/components/esign/signer-flow";
import { InvestorCommitmentSummary } from "@/components/esign/investor-summary";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { resolveMyEnvelopeRef } from "@/lib/investor-portal/esign";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { viewByToken } from "@/lib/development/server/esign/envelope-service";
import { isInvestorSnapshot } from "@/lib/esign/envelope-pure";
import { readRequestCtx } from "@/lib/esign/request-ctx";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Sign subscription · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

/**
 * Portal-initiated signing ceremony. The envelope must be one of the session
 * investor's own (investor_id match inside their org). The investor still has
 * to pass the one-time-code check and type their name before anything is
 * signed. Electronic signature with audit evidence — not a PSrE signature.
 */
export default async function InvestorEsignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const ref = await resolveMyEnvelopeRef(session.investorId, id);
  if (!ref) notFound();

  const res = await viewByToken(ref, await readRequestCtx());
  const snap = res.ok && isInvestorSnapshot(res.view.snapshot) ? res.view.snapshot : null;
  if (res.ok && !snap) notFound();

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle="Sign subscription"
    >
      <Link href="/investor-portal/commitments" className="text-xs text-ink-3 hover:underline">
        ← Back to commitments
      </Link>
      {!res.ok || !snap ? (
        <PortalCard>
          <h2 className="text-lg font-semibold text-ink mb-1">Cannot sign this document</h2>
          <p className="text-sm text-ink-2">{res.ok ? "Not available." : res.error}</p>
        </PortalCard>
      ) : (
        <div className="mt-4 flex flex-col gap-4 max-w-2xl">
          <h2 className="text-2xl font-semibold text-ink">{res.view.documentTitle}</h2>
          <InvestorCommitmentSummary s={snap} fingerprint={res.view.documentHash} />
          <SignerFlow
            mode={{ kind: "investor", envelopeId: id }}
            channels={res.view.otpChannels}
            status={res.view.status}
            signedAt={res.view.signedAt ? res.view.signedAt.toISOString() : null}
            emailMasked={res.view.signerEmailMasked}
            expectedName={res.view.expectedName}
            otpSent={res.view.otpSent}
            otpVerified={res.view.otpVerified}
            consentText={res.view.consentText}
            expiresAt={res.view.expiresAt.toISOString()}
            otpTtlMinutes={res.view.otpTtlMinutes}
            docNoun="commitment"
          />
        </div>
      )}
    </PortalShell>
  );
}
