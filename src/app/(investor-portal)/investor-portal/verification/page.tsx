import { humanize } from "@/lib/display";
import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { investors } from "@/lib/db/schema/investor-capital";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import {
  PortalBadge,
  PortalCard,
  PortalPageHeader,
  PortalSectionTitle,
} from "@/components/investor-portal/portal-primitives";
import { getKycOverview } from "@/lib/investor-kyc/core";
import {
  KYC_DOC_KIND_HINT,
  KYC_DOC_KIND_LABEL,
  canSubmitKyc,
  missingKycDocKinds,
} from "@/lib/investor-kyc/rules";
import { KycUploadPanel } from "./_kyc-upload-panel";
import { APP_TIME_ZONE } from "@/lib/timezone";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Verification · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

const STATUS_COPY = {
  not_started: { tone: "neutral", label: "Not started" },
  submitted: { tone: "warning", label: "Under review" },
  approved: { tone: "success", label: "Approved" },
  rejected: { tone: "danger", label: "Rejected" },
} as const;

export default async function InvestorVerificationPage() {
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);

  const db = requireDb();
  const [inv] = await db
    .select({ organizationId: investors.organizationId })
    .from(investors)
    .where(eq(investors.id, session.investorId))
    .limit(1);
  if (!inv) redirect("/investor-portal/login");
  const kyc = await getKycOverview(db, inv.organizationId, session.investorId);
  if (!kyc) redirect("/investor-portal/login");

  const copy = STATUS_COPY[kyc.kycStatus];
  const editable = canSubmitKyc(kyc.kycStatus);
  const stagedKinds = kyc.documents.filter((d) => d.staged).map((d) => d.kind);
  const missing = missingKycDocKinds(kyc.entityKind, stagedKinds);

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle="Verification"
    >
      <PortalPageHeader
        eyebrow="Verification"
        title="Identity verification (KYC)"
        sub="Upload your identity documents. Our team reviews them manually — nothing is checked automatically by a third-party provider."
      />

      <PortalCard>
        <PortalSectionTitle
          title="Status"
          action={<PortalBadge tone={copy.tone}>{copy.label}</PortalBadge>}
        />
        {kyc.kycStatus === "approved" ? (
          <p className="text-sm text-ink-2">
            Your documents were approved
            {kyc.reviewedAt ? ` on ${kyc.reviewedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE })}` : ""}. You can now
            sign your commitment agreements.
          </p>
        ) : kyc.kycStatus === "submitted" ? (
          <p className="text-sm text-ink-2">
            Submitted
            {kyc.submittedAt ? ` on ${kyc.submittedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE })}` : ""}. A member of the
            team will review your documents and you will see the result here.
          </p>
        ) : kyc.kycStatus === "rejected" ? (
          <p className="text-sm text-ink-2">
            Your last submission was not approved
            {kyc.rejectionReason ? `: ${humanize(kyc.rejectionReason)}` : "."} Please upload corrected
            documents below and submit again.
          </p>
        ) : (
          <p className="text-sm text-ink-2">
            Upload the documents below and submit them for review. This must be approved before
            you can sign a commitment agreement.
          </p>
        )}
        {kyc.override && kyc.kycStatus !== "approved" ? (
          <p className="mt-3 text-xs text-ink-3">
            Our team has enabled your account to proceed while verification is pending.
          </p>
        ) : null}
      </PortalCard>

      <section className="mt-5">
        <KycUploadPanel
          editable={editable}
          canSubmit={editable && missing.length === 0}
          slots={kyc.requiredKinds.map((k) => ({
            kind: k,
            label: KYC_DOC_KIND_LABEL[k],
            hint: KYC_DOC_KIND_HINT[k],
            current:
              kyc.documents.find((d) => d.kind === k && (editable ? d.staged : true))?.fileName ??
              null,
            uploaded: kyc.documents.some((d) => d.kind === k && (editable ? d.staged : true)),
          }))}
        />
      </section>
    </PortalShell>
  );
}
