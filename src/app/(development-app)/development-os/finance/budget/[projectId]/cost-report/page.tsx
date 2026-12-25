import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { ArrowLeft, Download } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import { requireOrgId } from "@/features/auth/require-org";
import { getProjectCostReport } from "@/lib/development/server/construction-money/cost-report";
import { formatMinorGrouped } from "@/lib/development/construction-money/cost-control-pure";
import { CostReportTable } from "@/components/development/construction-money/cost-report-table";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = { title: "Cost report · Development OS" };
export const dynamic = "force-dynamic";

export default async function ProjectCostReportPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  notFoundUnlessUuid(projectId);
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header"><div className="left"><h1>Cost report</h1></div></div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const organizationId = await requireOrgId();
  const [project] = await db
    .select({ id: projects.id, name: projects.name, slug: projects.slug })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!project) notFound();

  const report = await getProjectCostReport(db, organizationId, project.id);
  if (!report) notFound();
  const w = report.warnings;
  const usd = (v: bigint) => formatMinorGrouped(v, "USD");

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/finance/budget">Budget</Link> /{" "}
            <Link href={`/development-os/finance/budget/${project.id}`}>{project.name}</Link> / <span>Cost report</span>
          </div>
          <h1>{`${project.name} - cost report`}</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[760px]">
            Original budget, approved change orders and the revised budget against what is committed, invoiced,
            paid and held as retention. Cost-to-complete is an estimate (uncommitted budget plus the unclaimed part of
            open commitments) unless you override it for a category. All amounts are USD at the FX snapshot of each source document.
          </p>
        </div>
        <div className="actions">
          <a href={`/development-os/finance/budget/${project.id}/cost-report/export`} className="btn btn-secondary">
            <Download className="w-4 h-4" strokeWidth={1.75} /> Export CSV
          </a>
          <Link href={`/development-os/finance/budget/${project.id}`} className="btn btn-secondary">
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} /> Budget
          </Link>
        </div>
      </div>

      {(w.unappliedApprovedCos > 0 || w.missingFxItems > 0 || report.unallocatedPendingCoUsd !== 0n) && (
        <div className="card p-4 space-y-1 text-sm border-warn">
          {w.unappliedApprovedCos > 0 && (
            <p>
              {w.unappliedApprovedCos} approved change order{w.unappliedApprovedCos === 1 ? "" : "s"} ({usd(w.unappliedApprovedUsdMinor)}) not yet applied to the budget.
              Open the change order and choose a cost category.
            </p>
          )}
          {report.unallocatedPendingCoUsd !== 0n && (
            <p>Pending change orders without a category: {usd(report.unallocatedPendingCoUsd)} (not in any row below).</p>
          )}
          {w.missingFxItems > 0 && (
            <p className="text-danger">
              {w.missingFxItems} item{w.missingFxItems === 1 ? "" : "s"} skipped because no FX rate is on file for their date. Record an FX snapshot to include them.
            </p>
          )}
        </div>
      )}

      {report.rows.length === 0 ? (
        <EmptyState
          title="Nothing to report yet"
          description="Add budget lines, commitments or bills for this project and they will show up here."
        />
      ) : (
        <CostReportTable
          projectId={project.id}
          slug={project.slug}
          rows={report.rows.map((r) => ({
            categoryId: r.categoryId,
            code: r.categoryCode,
            name: r.categoryName,
            original: r.originalBudgetUsd.toString(),
            approvedCo: r.approvedCoUsd.toString(),
            revised: r.revisedBudgetUsd.toString(),
            committed: r.committedUsd.toString(),
            incurred: r.incurredUsd.toString(),
            paid: r.paidUsd.toString(),
            retention: r.retentionHeldUsd.toString(),
            ctc: r.costToCompleteUsd.toString(),
            autoCtc: r.autoCostToCompleteUsd.toString(),
            afc: r.anticipatedFinalCostUsd.toString(),
            variance: r.varianceUsd.toString(),
            variancePct: r.variancePercentBps === null ? null : Number(r.variancePercentBps) / 100,
            pending: r.pendingCoExposureUsd.toString(),
            overridden: r.isOverridden,
            overrideNote: r.overrideNote,
            overrideSetBy: r.overrideSetByName ?? null,
            overrideSetAt: r.overrideSetAt ?? null,
            percentComplete: r.percentCompleteBps === null ? null : Number(r.percentCompleteBps) / 100,
            isOverrun: r.isOverrun,
            isUnbudgeted: r.isUnbudgeted,
            canOverride: r.categoryId !== "uncategorised",
          }))}
          totals={{
            original: report.totals.originalBudgetUsd.toString(),
            approvedCo: report.totals.approvedCoUsd.toString(),
            revised: report.totals.revisedBudgetUsd.toString(),
            committed: report.totals.committedUsd.toString(),
            incurred: report.totals.incurredUsd.toString(),
            paid: report.totals.paidUsd.toString(),
            retention: report.totals.retentionHeldUsd.toString(),
            ctc: report.totals.costToCompleteUsd.toString(),
            afc: report.totals.anticipatedFinalCostUsd.toString(),
            variance: report.totals.varianceUsd.toString(),
            pending: report.totals.pendingCoExposureUsd.toString(),
            percentComplete: report.totals.percentCompleteBps === null ? null : Number(report.totals.percentCompleteBps) / 100,
          }}
        />
      )}
    </DevelopmentShell>
  );
}
