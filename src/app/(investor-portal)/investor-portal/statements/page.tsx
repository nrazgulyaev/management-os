import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Download } from "lucide-react";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { CapitalStatementView, RangeForm } from "@/components/investors/capital-statement-view";
import { dateKey, resolveRange } from "@/lib/development/server/investor-statements/statement-pure";
import {
  loadInvestorStatement,
  loadInvestorWithholding,
  orgIdOfSessionInvestor,
} from "@/lib/development/server/investor-statements/statement-queries";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Capital account statement · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function PortalStatementsPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; from?: string; to?: string }>;
}) {
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const sp = await searchParams;
  const range = resolveRange(sp, dateKey(new Date()));
  const orgId = await orgIdOfSessionInvestor(session.investorId);

  const ok = !("error" in range) && orgId;
  const [statement, withholding] = ok
    ? await Promise.all([
        loadInvestorStatement(orgId, session.investorId, range.from, range.to),
        loadInvestorWithholding(orgId, session.investorId, range.from, range.to),
      ])
    : [null, null];

  return (
    <PortalShell
      strings={strings}
      investorName={session.investorLegalName}
      investorCode={session.investorCode}
      pageTitle="Statement"
    >
      <div className="flex flex-col gap-5">
        <header className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <div className="label">Documents</div>
            <h1 className="display mt-1.5 text-[26px] font-medium tracking-[-0.02em] text-ink sm:text-[29px]">
              Capital account statement
            </h1>
            <p className="mt-1.5 text-[13.5px] text-ink-3">
              Your contributions, distributions, withholding and balance, per project. Read-only.
            </p>
          </div>
          {"error" in range ? null : (
            <a
              href={`/api/investor-portal/statement?from=${range.from}&to=${range.to}`}
              className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-2 text-[13px] font-medium"
            >
              <Download className="h-4 w-4" strokeWidth={1.75} /> Download PDF
            </a>
          )}
        </header>
        <RangeForm from={"error" in range ? "" : range.from} to={"error" in range ? "" : range.to} />
        {"error" in range ? (
          <p className="text-sm text-ink-3">{range.error}</p>
        ) : statement && withholding ? (
          <CapitalStatementView statement={statement} withholding={withholding} />
        ) : (
          <p className="text-sm text-ink-3">Statement unavailable.</p>
        )}
      </div>
    </PortalShell>
  );
}
