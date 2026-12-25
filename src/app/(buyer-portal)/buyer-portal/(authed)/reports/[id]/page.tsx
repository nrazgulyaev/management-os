import { showDate } from "@/lib/display";
import { stayDay } from "@/lib/stay-dates";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { getBuyerProgressReport } from "@/lib/buyer-portal/reports";
import { listBuyerUnits } from "@/lib/buyer-portal/units";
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
  const units = await listBuyerUnits(buyer.buyerId);
  const photo = units.find((u) => u.project.id === report.projectId)?.project.heroImageUrl ?? null;
  const notes = (
    [
      ["Done in this period", report.worksCompletedSummary],
      ["Planned next", report.worksPlannedSummary],
      ["Worth knowing", report.highlightedRisks],
      ["From the management team", report.managementCommentary],
    ] as [string, string | null][]
  ).filter((n): n is [string, string] => Boolean(n[1]?.trim()));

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
        photo="project-aerial"
        photoUrl={photo}
        title={report.nextMilestone ?? "Construction update"}
        lead={`${stayDay(report.reportingPeriodStart)} to ${stayDay(report.reportingPeriodEnd)}`}
      >
        {report.currentProgressPercentage != null && (
          <GlassStat label="Built" value={`${Math.round(Number(report.currentProgressPercentage))}%`} />
        )}
        {report.expectedHandoverDate && <GlassStat label="Handover expected" value={showDate(report.expectedHandoverDate)} />}
      </PortalHeading>

      <div className="villa-grid">
        {notes.map(([title, text]) => (
          <article key={title} className="soft-card quarter-note">
            <h2>{title}</h2>
            <p>{text}</p>
          </article>
        ))}
      </div>

      {report.publishedAt ? (
        <p className="text-[14px] text-ink-tertiary pt-4">
          Published {new Date(report.publishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE })}
        </p>
      ) : null}
    </BuyerShell>
  );
}
