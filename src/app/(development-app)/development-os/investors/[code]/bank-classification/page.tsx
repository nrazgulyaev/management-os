import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireDb } from "@/lib/db/client";
import { requireOrgId } from "@/features/auth/require-org";
import { getInvestor } from "@/lib/development/server/investors";
import { getClassification, listBankRequests } from "@/lib/investor-bank/core";
import { PAYOUT_ACCOUNT_COOLING_OFF_HOURS, pickUsableAccount } from "@/lib/investor-bank/pure";
import { BankRequestControls, ClassificationForm } from "@/components/development/investors/bank-classification-panel";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata: Metadata = { title: "Payout account & classification · Development OS" };
export const dynamic = "force-dynamic";

const fmt = (d: Date | null) => (d ? d.toLocaleString(undefined, { timeZone: APP_TIME_ZONE }) : "—");

export default async function InvestorBankClassificationPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const investor = await getInvestor(decodeURIComponent(code));
  if (!investor) notFound();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const [requests, cls] = await Promise.all([
    listBankRequests(db, organizationId, investor.id),
    getClassification(db, organizationId, investor.id),
  ]);
  const active = pickUsableAccount(requests, new Date());

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/investors">Investors</Link> /{" "}
            <Link href={`/development-os/investors/${investor.investorCode}`}>{investor.investorCode}</Link> / <span>Payout &amp; classification</span>
          </div>
          <h1>Payout account &amp; classification</h1>
        </div>
      </div>

      <div className="space-y-5">
        <Card padding="default">
          <h3 className="mb-2 font-medium">Payout account requests</h3>
          <p className="mb-3 text-xs text-ink-3">
            Approval makes an account eligible only after a {PAYOUT_ACCOUNT_COOLING_OFF_HOURS}-hour cooling-off. You cannot
            approve a request you submitted. Account numbers are never shown (last 4 only).
          </p>
          <div className="mb-3 text-sm">
            Active account:{" "}
            {active ? (
              <span className="font-mono">{active.holderName} · {active.bankName} · {active.accountMasked} · {active.currency}</span>
            ) : (
              <span className="text-ink-3">none usable</span>
            )}
          </div>
          {requests.length === 0 ? (
            <p className="text-sm text-ink-3">No requests.</p>
          ) : (
            <table className="data">
              <thead><tr><th>Account</th><th>Bank</th><th>Status</th><th>Submitted</th><th>Usable from</th><th /></tr></thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td><span className="font-mono">{r.accountMasked}</span> · {r.holderName}</td>
                    <td>{r.bankName} · {r.currency}/{r.country}</td>
                    <td><HandoffBadge tone={r.status === "approved" ? "ok" : r.status === "pending" ? "warn" : "soft"}>{humanize(r.status)}</HandoffBadge></td>
                    <td>{fmt(r.submittedAt)}</td>
                    <td>{fmt(r.usableFrom)}</td>
                    <td>{r.status === "pending" ? <BankRequestControls requestId={r.id} /> : r.decisionNote ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card padding="default">
          <h3 className="mb-2 font-medium">Investor classification</h3>
          <p className="mb-3 text-xs text-ink-3">
            Recorded data only (tax / compliance reporting). It does not change any payout or withholding calculation yet.
          </p>
          <ClassificationForm
            investorId={investor.id}
            initial={{
              investorKind: cls?.investorKind ?? "individual",
              residencyStatus: cls?.residencyStatus ?? "non_resident",
              taxResidencyCountry: cls?.taxResidencyCountry ?? "",
              accreditation: cls?.accreditation ?? "none",
              accreditationEvidence: cls?.accreditationEvidence ?? "",
              isPep: cls?.isPep ?? false,
              pepNote: cls?.pepNote ?? "",
              sourceOfFunds: cls?.sourceOfFunds ?? "",
            }}
          />
        </Card>
      </div>
    </DevelopmentShell>
  );
}
