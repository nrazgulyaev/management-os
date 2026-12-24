import { humanize, showDate } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, THead, TBody, TR, TH, TD, TDNum } from "@/components/ui/table";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import { getDb } from "@/lib/db/client";
import { getDevelopmentProjectBySlug } from "@/lib/development/server/projects";
import { listChangeOrders } from "@/lib/development/server/change-orders/change-order-queries";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata: Metadata = { title: "Change orders · Development OS" };
export const dynamic = "force-dynamic";

const STATUS_TONE: Record<
  string,
  "info" | "ok" | "warn" | "danger" | "soft"
> = {
  requested: "warn",
  under_review: "info",
  approved: "info",
  in_progress: "info",
  completed: "ok",
  rejected: "danger",
  cancelled: "soft",
};

export default async function ChangeOrdersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const db = getDb();
  if (!db) {
    return (
      <DevelopmentShell>
        <div className="page-header">
          <div className="left">
            <h1>Change orders</h1>
          </div>
        </div>
        <EmptyState title="Database not configured" description="The database is not connected yet." />
      </DevelopmentShell>
    );
  }
  const detail = await getDevelopmentProjectBySlug(slug);
  if (!detail || detail.source !== "db") notFound();
  const { project } = detail;
  const cos = await safeQuery(
    "listChangeOrders",
    listChangeOrders({ projectId: project.realProjectId }),
    [],
    4000,
  );

  const totalCost = cos
    .filter((c) => ["approved", "in_progress", "completed"].includes(c.status))
    .reduce((acc, c) => acc + Number(c.costImpactMinor), 0);
  const totalSchedule = cos
    .filter((c) => ["approved", "in_progress", "completed"].includes(c.status))
    .reduce((acc, c) => acc + c.scheduleImpactDays, 0);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href={`/development-os/projects/${slug}`}>{project.name}</Link>{" "}
            / <span>Change orders</span>
          </div>
          <h1>Change orders / variations</h1>
          <div className="label mt-2">
            {cos.length} change order{cos.length === 1 ? "" : "s"} · net cost
            impact ${(totalCost / 100).toLocaleString()} · schedule{" "}
            {totalSchedule >= 0 ? "+" : ""}
            {totalSchedule}d
          </div>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Scope changes with cost + schedule impact. Cost and schedule impacts
            can be NEGATIVE (downgrades save money/time). Approval routing follows
            the configured approval-thresholds matrix.
          </p>
        </div>
        <div className="actions">
          <Link
            href={`/development-os/projects/${slug}/change-orders/new`}
            className="btn btn-accent"
          >
            <Plus className="w-4 h-4" strokeWidth={1.75} />
            New change order
          </Link>
          <Link
            href={`/development-os/finance/budget/${project.realProjectId}/cost-report`}
            className="btn btn-secondary"
          >
            Cost report
          </Link>
          <Link
            href={`/development-os/projects/${slug}`}
            className="btn btn-secondary"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            Project
          </Link>
        </div>
      </div>

      {cos.length === 0 ? (
        <EmptyState
          title="No change orders yet"
          description="Use 'New change order' to log the first scope change."
        />
      ) : (
        <div className="mt-[18px]">
          <h2 className="section-title">Log</h2>
          <Table>
            <THead>
              <TR>
                <TH>Code</TH>
                <TH>Title</TH>
                <TH>Initiator</TH>
                <TH>Cost impact</TH>
                <TH>Schedule</TH>
                <TH>Status</TH>
                <TH>Budget</TH>
                <TH>Requested</TH>
              </TR>
            </THead>
            <TBody>
              {cos.map((c) => (
                <TR key={c.id}>
                  <TD className="font-mono text-xs">
                    <Link
                      href={`/development-os/projects/${slug}/change-orders/${c.changeOrderCode}`}
                      className="hover:underline"
                    >
                      {c.changeOrderCode}
                    </Link>
                  </TD>
                  <TD className="text-sm">{c.title}</TD>
                  <TD className="text-xs">{humanize(c.initiatedByType)}</TD>
                  <TDNum
                    className={
                      Number(c.costImpactMinor) > 0
                        ? "text-warning"
                        : Number(c.costImpactMinor) < 0
                          ? "text-success"
                          : ""
                    }
                  >
                    {Number(c.costImpactMinor) >= 0 ? "+" : ""}
                    {(Number(c.costImpactMinor) / 100).toLocaleString()}{" "}
                    {c.costImpactCurrency}
                  </TDNum>
                  <TDNum
                    className={
                      c.scheduleImpactDays > 0
                        ? "text-warning"
                        : c.scheduleImpactDays < 0
                          ? "text-success"
                          : ""
                    }
                  >
                    {c.scheduleImpactDays >= 0 ? "+" : ""}
                    {c.scheduleImpactDays}d
                  </TDNum>
                  <TD>
                    <HandoffBadge tone={STATUS_TONE[c.status] ?? "soft"}>
                      {humanize(c.status)}
                    </HandoffBadge>
                  </TD>
                  <TD className="text-xs">
                    {c.budgetAppliedAt && !c.budgetReversedAt
                      ? "Applied"
                      : c.budgetReversedAt
                        ? "Reversed"
                        : ["approved", "in_progress", "completed"].includes(c.status)
                          ? "Not applied"
                          : "-"}
                  </TD>
                  <TD className="text-xs">{showDate(c.requestedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
    </DevelopmentShell>
  );
}
