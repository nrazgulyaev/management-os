import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { CapitalStatementView, RangeForm } from "@/components/investors/capital-statement-view";
import { dateKey, resolveRange } from "@/lib/development/server/investor-statements/statement-pure";
import {
  loadInvestorStatement,
  loadInvestorWithholding,
  loadStatementInvestor,
  resolveInvestorId,
} from "@/lib/development/server/investor-statements/statement-queries";

export const metadata: Metadata = { title: "Capital account statement · Development OS" };
export const dynamic = "force-dynamic";

export default async function InvestorStatementsPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ year?: string; from?: string; to?: string }>;
}) {
  await requireInternalUser();
  const orgId = await requireOrgId();
  const { code } = await params;
  const sp = await searchParams;
  const investorId = await resolveInvestorId(orgId, decodeURIComponent(code));
  if (!investorId) notFound();
  const inv = await loadStatementInvestor(orgId, investorId);
  if (!inv) notFound();

  const range = resolveRange(sp, dateKey(new Date()));
  const qs = "error" in range ? "" : `?from=${range.from}&to=${range.to}`;

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/investors">Investors</Link> /{" "}
            <Link href={`/development-os/investors/${inv.code}`}>{inv.code}</Link> / <span>Statement</span>
          </div>
          <div className="label">{inv.legalName}</div>
          <h1>Capital account statement</h1>
          <p className="mt-2 max-w-[680px] text-[13px] text-ink-3">
            Opening balance, contributions, distributions by type, withdrawals and closing balance per project, rolled forward from the capital-account ledger. Closing balance reconciles to the wallet ledger.
          </p>
        </div>
        <div className="actions">
          {"error" in range ? null : (
            <Button asChild variant="secondary">
              <a href={`/api/development/investors/${encodeURIComponent(inv.code)}/statement${qs}`}>
                <Download className="h-4 w-4" strokeWidth={1.75} /> PDF
              </a>
            </Button>
          )}
        </div>
      </div>
      <RangeForm from={"error" in range ? "" : range.from} to={"error" in range ? "" : range.to} />
      {"error" in range ? (
        <div className="mt-4"><EmptyState title="Invalid range" description={range.error} /></div>
      ) : (
        <Body orgId={orgId} investorId={investorId} from={range.from} to={range.to} />
      )}
    </DevelopmentShell>
  );
}

async function Body({ orgId, investorId, from, to }: { orgId: string; investorId: string; from: string; to: string }) {
  const [statement, withholding] = await Promise.all([
    loadInvestorStatement(orgId, investorId, from, to),
    loadInvestorWithholding(orgId, investorId, from, to),
  ]);
  if (!statement || !withholding) notFound();
  return <CapitalStatementView statement={statement} withholding={withholding} />;
}
