import { humanize, showDate, showMoment } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, Phone, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Kpi, Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { getInvestor } from "@/lib/development/server/investors";
import { getDevelopmentProjects } from "@/lib/development/server/projects";
import { getInvestorDrafts } from "@/lib/development/server/investor-qa-actions";
import { InvestorQaPanel } from "@/components/development/investors/investor-qa-panel";
import { IdentityDocsSection } from "@/components/identity-docs/identity-docs-section";
import { KycReviewPanel } from "@/components/development/investors/kyc-review-panel";
import { requireOrgId } from "@/features/auth/require-org";
import { getKycOverview, listInvestorSignatures } from "@/lib/investor-kyc/core";
import { KYC_DOC_KIND_LABEL, isKycDocKind } from "@/lib/investor-kyc/rules";
import { InvestorBriefCard } from "@/components/development/investors/investor-brief-card";
import { getInvestorBrief } from "@/lib/development/server/investor-updates/updates";
import { CommitmentModalForm } from "@/components/development/investors/commitment-modal-form";
import {
  COMMITMENT_STATUS_LABEL,
  CURRENCY_LABEL,
  INVESTOR_STATUS_LABEL,
  INVESTOR_TYPE_LABEL,
  REPORTING_LANGUAGE_LABEL,
  formatCurrencyMinor,
  formatUsdMinor,
} from "@/lib/development/constants/investor-constants";
import { isSuperAdminContext } from "@/features/auth/require-super-admin";
import { startImpersonatingInvestor } from "@/features/investor-portal/impersonation-actions";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata: Metadata = {
  title: "Investor detail · Development OS",
};
export const dynamic = "force-dynamic";

async function viewAsInvestorAction(formData: FormData) {
  "use server";
  const investorId = formData.get("investorId");
  if (typeof investorId === "string" && investorId) await startImpersonatingInvestor(investorId);
}

export default async function InvestorDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const db = getDb();
  const investor = db ? await getInvestor(decodeURIComponent(code)) : null;

  if (!investor) {
    if (!db) {
      return (
        <DevelopmentShell>
          <div className="page-header">
            <div className="left">
              <div className="crumb">
                <Link href="/development-os">Development OS</Link> /{" "}
                <Link href="/development-os/investors">Investors</Link> /{" "}
                <span>Detail</span>
              </div>
              <h1>Investor detail</h1>
            </div>
          </div>
          <EmptyState
            title="Database not configured"
            description="The database is not connected yet."
            action={<HandoffBadge tone="warn">The database is not connected yet.</HandoffBadge>}
          />
        </DevelopmentShell>
      );
    }
    notFound();
  }

  // Phase 4 #3 — KYC (manual review) + e-signature evidence, org-scoped.
  const kycOrgId = await requireOrgId();
  const kyc = db ? await getKycOverview(db, kycOrgId, investor.id) : null;
  const signatures = db ? await listInvestorSignatures(db, kycOrgId, investor.id) : [];

  // Pre-call brief — read-only, all real data, org-scoped.
  const brief = db ? await getInvestorBrief(kycOrgId, investor.id).catch(() => null) : null;

  // Stage 3.B — Investor Q&A drafts (HITL).
  const qaDrafts = await getInvestorDrafts(investor.id, 20).catch(() => []);

  // Platform operators only; a company administrator does not see the button.
  const { ok: canViewAsInvestor } = await isSuperAdminContext();

  // Add-commitment modal: this investor is locked (single-element list), and
  // real DB projects are offered (the action org-scopes the project check).
  const projects = await getDevelopmentProjects().catch(() => []);
  const investorOption = [
    {
      id: investor.id,
      investorCode: investor.investorCode,
      legalName: investor.legalName,
    },
  ];
  const projectOptions = projects
    .filter((p) => p.source === "db")
    .map((p) => ({ id: p.realProjectId, name: p.name ?? p.slug }));

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/investors">Investors</Link> /{" "}
            <span>{investor.legalName}</span>
          </div>
          <div className="label">{`${investor.investorCode} · ${INVESTOR_TYPE_LABEL[investor.investorType]}`}</div>
          <h1>{investor.legalName}</h1>
          {investor.notes ? (
            <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
              {investor.notes}
            </p>
          ) : null}
        </div>
        <div className="actions">
          <div className="flex items-center gap-2">
            <Button asChild>
              <Link
                href={`/development-os/investors/${investor.investorCode}/grant-access`}
              >
                Portal access
              </Link>
            </Button>
            {canViewAsInvestor ? (
              <form action={viewAsInvestorAction}>
                <input type="hidden" name="investorId" value={investor.id} />
                <Button type="submit" variant="secondary">
                  View as investor
                </Button>
              </form>
            ) : null}
            <Button asChild variant="secondary">
              <Link href="/development-os/investors">
                <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
                All investors
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <div>
        <h2 className="section-title">Profile</h2>
        <Card padding="default">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <ProfileField
              icon={<Mail className="w-3.5 h-3.5" />}
              label="Email"
              value={investor.contactEmail ?? "—"}
            />
            <ProfileField
              icon={<Phone className="w-3.5 h-3.5" />}
              label="Phone"
              value={investor.contactPhone ?? "—"}
            />
            <ProfileField
              icon={<Globe className="w-3.5 h-3.5" />}
              label="Tax residency"
              value={investor.taxResidency ?? "—"}
            />
            <ProfileField
              label="Reporting"
              value={`${CURRENCY_LABEL[investor.primaryCurrency]} · ${REPORTING_LANGUAGE_LABEL[investor.reportingLanguage]}`}
            />
          </div>
          <div className="mt-3">
            <HandoffBadge
              tone={
                investor.status === "active"
                  ? "ok"
                  : investor.status === "exited"
                    ? "soft"
                    : "warn"
              }
            >
              {INVESTOR_STATUS_LABEL[investor.status]}
            </HandoffBadge>
          </div>
        </Card>
      </div>

      <div>
        <h2 className="section-title">Capital</h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Kpi
            label="Committed"
            value={formatUsdMinor(BigInt(investor.totalCommittedUsdMinor))}
            sub={`${investor.commitmentCount} commitments`}
            tone="accent"
          />
          <Kpi
            label="Drawn"
            value={formatUsdMinor(BigInt(investor.totalDrawnUsdMinor))}
            sub="Capital received"
          />
          <Kpi
            label="Distributed"
            value={formatUsdMinor(BigInt(investor.totalDistributedUsdMinor))}
            sub="Capital + profit"
            tone="success"
          />
          <Kpi
            label="In wallet"
            value={formatUsdMinor(BigInt(investor.walletAvailableTotalUsdMinor))}
            sub="Available to withdraw"
          />
        </div>
      </div>

      {brief ? <InvestorBriefCard brief={brief} /> : null}

      <div>
        <div className="flex items-baseline justify-between mb-2.5">
          <div className="label">Commitments</div>
          <CommitmentModalForm
            investors={investorOption}
            projects={projectOptions}
          />
        </div>
        {investor.commitments.length === 0 ? (
          <EmptyState
            title="No commitments yet"
            description="Open a capital commitment for this investor to start tracking capital calls, drawdowns, and distributions."
            action={
              <CommitmentModalForm
                investors={investorOption}
                projects={projectOptions}
              />
            }
          />
        ) : (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="data w-full">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Project</th>
                    <th className="num">Committed</th>
                    <th className="num">Profit %</th>
                    <th className="num">Priority</th>
                    <th className="num">Drawn</th>
                    <th className="num">Drawn %</th>
                    <th className="num">In wallet</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {investor.commitments.map((c) => (
                    <tr key={c.id}>
                      <td className="font-mono text-xs">
                        <Link
                          href={`/development-os/commitments/${c.id}`}
                          className="hover:underline"
                        >
                          {c.commitmentCode}
                        </Link>
                      </td>
                      <td>
                        {c.projectName ? (
                          <Link
                            href={`/development-os/projects/${c.projectSlug}`}
                            className="hover:underline text-xs"
                          >
                            {c.projectName}
                          </Link>
                        ) : (
                          <span className="text-xs text-ink-3">
                            Multi-project
                          </span>
                        )}
                      </td>
                      <td className="num">
                        {formatCurrencyMinor(
                          BigInt(c.committedAmountMinor),
                          c.committedCurrency,
                        )}
                        <div className="text-[10px] text-ink-4">
                          ≈ {formatUsdMinor(BigInt(c.committedAmountUsdMinor))}
                        </div>
                      </td>
                      <td className="num">
                        {Number(c.profitSharePercent).toFixed(1)}%
                      </td>
                      <td className="num">{humanize(c.capitalReturnPriority)}</td>
                      <td className="num">
                        {formatUsdMinor(BigInt(c.drawnUsdMinor))}
                      </td>
                      <td className="num">{c.drawnPercent.toFixed(1)}%</td>
                      <td className="num">
                        {formatUsdMinor(BigInt(c.walletAvailableUsdMinor))}
                      </td>
                      <td>
                        <HandoffBadge
                          tone={
                            c.status === "active"
                              ? "ok"
                              : c.status === "fully_called"
                                ? "info"
                                : c.status === "closed"
                                  ? "soft"
                                  : "warn"
                          }
                        >
                          {COMMITMENT_STATUS_LABEL[c.status]}
                        </HandoffBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {kyc ? (
        <div>
          <h2 className="section-title">KYC &amp; e-signature</h2>
          <Card padding="default">
            <div className="flex flex-wrap items-center gap-3">
              <HandoffBadge
                tone={
                  kyc.kycStatus === "approved"
                    ? "ok"
                    : kyc.kycStatus === "rejected"
                      ? "warn"
                      : kyc.kycStatus === "submitted"
                        ? "info"
                        : "soft"
                }
              >
                {`KYC: ${kyc.kycStatus.replace("_", " ")}`}
              </HandoffBadge>
              <span className="text-xs text-ink-3">
                Manual review · {humanize(kyc.entityKind)} investor
                {kyc.submittedAt ? ` · submitted ${showDate(kyc.submittedAt)}` : ""}
              </span>
              {kyc.override ? (
                <HandoffBadge tone="warn">Gate override active</HandoffBadge>
              ) : null}
            </div>
            {kyc.rejectionReason && kyc.kycStatus === "rejected" ? (
              <p className="mt-2 text-xs text-ink-3">Rejected: {humanize(kyc.rejectionReason)}</p>
            ) : null}
            {kyc.override?.reason ? (
              <p className="mt-2 text-xs text-ink-3">
                Override reason: {kyc.override.reason} ({showDate(kyc.override.at)})
              </p>
            ) : null}
            <div className="mt-3">
              <div className="mb-1 text-[11px] uppercase tracking-wide text-ink-tertiary">
                Documents
              </div>
              {kyc.documents.length === 0 ? (
                <p className="text-xs text-ink-3">Nothing uploaded yet.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {kyc.documents.map((d) => (
                    <li key={d.documentId} className="flex items-center gap-2">
                      <span>{isKycDocKind(d.kind) ? KYC_DOC_KIND_LABEL[d.kind] : humanize(d.kind)}</span>
                      <a
                        href={`/api/documents/${d.documentId}/download`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs underline"
                      >
                        {d.fileName ?? "download"}
                      </a>
                      {d.staged ? (
                        <span className="text-[11px] text-ink-3">(not yet submitted)</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-4 border-t border-line-soft pt-4">
              <div className="mb-1 text-[11px] uppercase tracking-wide text-ink-tertiary">
                Identity documents (private - opening a file is logged)
              </div>
              <IdentityDocsSection subjectType="investor" subjectId={investor.id} canReview />
            </div>
            <div className="mt-4 border-t border-line-soft pt-4 text-sm">
              <Link
                href={`/development-os/investors/${investor.investorCode}/bank-classification`}
                className="underline"
              >
                Payout account approval &amp; investor classification
              </Link>
            </div>
            <div className="mt-4 border-t border-line-soft pt-4">
              <KycReviewPanel
                investorId={investor.id}
                status={kyc.kycStatus}
                hasOverride={Boolean(kyc.override)}
              />
            </div>
            <div className="mt-4 border-t border-line-soft pt-4">
              <div className="mb-1 text-[11px] uppercase tracking-wide text-ink-tertiary">
                Commitment signatures (typed-name electronic signature)
              </div>
              {signatures.length === 0 ? (
                <p className="text-xs text-ink-3">No commitment has been signed in the portal yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="data w-full">
                    <thead>
                      <tr>
                        <th>Commitment</th>
                        <th>Signed by</th>
                        <th>When</th>
                        <th>Agreement fingerprint</th>
                        <th>IP</th>
                        <th>Method</th>
                      </tr>
                    </thead>
                    <tbody>
                      {signatures.map((s) => (
                        <tr key={s.id}>
                          <td className="font-mono text-xs">{s.commitmentCode ?? "—"}</td>
                          <td>
                            {s.signerName}
                            {s.signerEmail ? (
                              <div className="text-[10px] text-ink-4">{s.signerEmail}</div>
                            ) : null}
                          </td>
                          <td className="text-xs">{showMoment(s.signedAt)}</td>
                          <td className="max-w-[220px] break-all font-mono text-[10px]">
                            {s.agreementHash}
                          </td>
                          <td className="text-xs">{s.ipAddress ?? "—"}</td>
                          <td className="text-xs">{humanize(s.method)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        </div>
      ) : null}

      <div>
        <h2 className="section-title">AI</h2>
        <p className="text-[13px] text-ink-3 mb-3 max-w-[680px]">
          Paste the investor&apos;s question and AI drafts an answer from their real figures. You check it before it is sent.
        </p>
        <InvestorQaPanel
          investorId={investor.id}
          investorReportingLanguage={investor.reportingLanguage}
          drafts={qaDrafts.map((d) => ({
            id: d.id,
            question: d.question,
            questionLanguage: d.questionLanguage,
            responseLanguage: d.responseLanguage,
            draftResponse: d.draftResponse,
            approvedResponse: d.approvedResponse,
            status: d.status as
              | "draft"
              | "approved"
              | "edited_approved"
              | "rejected"
              | "sent",
            sentAt: d.sentAt,
            sentVia: d.sentVia,
            generatedAt: d.generatedAt,
          }))}
        />
      </div>
    </DevelopmentShell>
  );
}

function ProfileField({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] uppercase tracking-wide text-ink-tertiary flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      <span className="text-ink">{value}</span>
    </div>
  );
}
