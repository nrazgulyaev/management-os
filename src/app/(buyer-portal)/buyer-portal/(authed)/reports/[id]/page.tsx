import { showDate } from "@/lib/display";
import { stayDay } from "@/lib/stay-dates";
import { PortalHeading } from "@/components/layout/portal-page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getBuyerProgressReport } from "@/lib/buyer-portal/reports";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = {
  title: "Progress report · Buyer Portal",
};
export const dynamic = "force-dynamic";

export default async function BuyerReportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  const buyer = session;

  // No RLS — only return the report if it belongs to a project the buyer owns
  // a unit in (and is published); guessed/foreign ids 404.
  const report = await getBuyerProgressReport(buyer.buyerId, id);
  if (!report) notFound();

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <Link
        href="/buyer-portal/reports"
        className="inline-flex items-center gap-1 text-sm text-ink-secondary hover:text-ink transition-colors"
      >
        <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
        All reports
      </Link>

      <PortalHeading
        title={<>{report.nextMilestone ?? "Construction update"}</>}
        lead={<>{stayDay(report.reportingPeriodStart)} to {stayDay(report.reportingPeriodEnd)}
          {report.currentProgressPercentage != null && (
            <>
              {" · "}
              <span className="font-medium text-ink">
                {Number(report.currentProgressPercentage).toFixed(0)}% complete
              </span>
            </>
          )}</>}
      />

      {report.worksCompletedSummary && (
        <section className="rounded-lg border border-line-soft bg-surface p-5">
          <h3 className="text-sm font-medium text-ink-secondary mb-2">
            Completed this period
          </h3>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">
            {report.worksCompletedSummary}
          </p>
        </section>
      )}

      {report.worksPlannedSummary && (
        <section className="rounded-lg border border-line-soft bg-surface p-5">
          <h3 className="text-sm font-medium text-ink-secondary mb-2">
            Planned next
          </h3>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">
            {report.worksPlannedSummary}
          </p>
        </section>
      )}

      {report.expectedHandoverDate && (
        <section className="rounded-lg border border-line-soft bg-surface p-5">
          <h3 className="text-sm font-medium text-ink-secondary mb-1">
            Expected handover
          </h3>
          <p className="text-sm text-ink">{showDate(report.expectedHandoverDate)}</p>
        </section>
      )}

      {report.highlightedRisks && (
        <section className="rounded-lg border border-warning bg-warning-weak p-5">
          <h3 className="text-sm font-medium text-ink mb-2">
            Highlighted risks
          </h3>
          <p className="text-sm text-ink whitespace-pre-wrap leading-relaxed">
            {report.highlightedRisks}
          </p>
        </section>
      )}

      {report.managementCommentary && (
        <section className="rounded-lg border border-line-soft bg-surface p-5">
          <h3 className="text-sm font-medium text-ink-secondary mb-2">
            From the management team
          </h3>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap leading-relaxed">
            {report.managementCommentary}
          </p>
        </section>
      )}

      {report.publishedAt ? (
        <p className="text-[14px] text-ink-tertiary pt-4">
          Published {new Date(report.publishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE })}
        </p>
      ) : null}
    </BuyerShell>
  );
}
