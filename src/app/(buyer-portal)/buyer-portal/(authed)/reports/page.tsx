import { stayDay } from "@/lib/stay-dates";
import { EmptyState } from "@/components/ui/empty-state";
import { PortalHeading } from "@/components/layout/portal-page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { listBuyerProgressReports } from "@/lib/buyer-portal/reports";

export const metadata: Metadata = { title: "Progress reports · Buyer Portal" };
export const dynamic = "force-dynamic";

export default async function BuyerReportsPage() {
  const session = await getBuyerSession();
  if (!session) redirect("/buyer-portal/login");
  const buyer = session;

  // No RLS on the connection — scope explicitly to the buyer's own projects.
  const reports = await listBuyerProgressReports(buyer.buyerId);

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <PortalHeading
        title="Progress reports"
        lead={<>Curated construction updates for the projects where you own a villa.</>}
      />

      {reports.length === 0 ? (
        <div className="card">
          <EmptyState variant="first-run" title="No published reports yet" body="Check back after the next site visit." />
        </div>
      ) : (
        <ul className="space-y-3">
          {reports.map((r) => (
            <li
              key={r.id}
              className="rounded-lg border border-line-soft bg-surface p-5"
            >
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-ink">
                    {r.nextMilestone ?? "Construction update"}
                  </div>
                  <div className="text-xs text-ink-tertiary mt-0.5">
                    {stayDay(r.reportingPeriodStart)} to {stayDay(r.reportingPeriodEnd)}
                    {r.currentProgressPercentage != null && (
                      <>
                        {" · "}
                        {Number(r.currentProgressPercentage).toFixed(0)}% complete
                      </>
                    )}
                  </div>
                </div>
                <Link
                  href={`/buyer-portal/reports/${r.id}`}
                  className="portal-link"
                >
                  Read full report
                </Link>
              </div>
              {r.worksCompletedSummary && (
                <p className="text-sm text-ink-secondary mt-3 leading-relaxed line-clamp-3">
                  {r.worksCompletedSummary}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </BuyerShell>
  );
}
