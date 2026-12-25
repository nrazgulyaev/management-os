import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import { ReportShot } from "@/components/buyer-portal/villa-blocks";
import { CardHead, ValueLine } from "@/components/portal/portal-blocks";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { listBuyerProgressReports } from "@/lib/buyer-portal/reports";
import { listBuyerUnits } from "@/lib/buyer-portal/units";
import { showDate } from "@/lib/display";

export const metadata: Metadata = { title: "Progress reports · Buyer Portal" };
export const dynamic = "force-dynamic";

const month = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });

export default async function BuyerReportsPage() {
  const buyer = await getBuyerSession();
  if (!buyer) redirect("/buyer-portal/login");

  // No RLS on the connection: both reads are scoped to this buyer.
  const [reports, units] = await Promise.all([
    listBuyerProgressReports(buyer.buyerId),
    listBuyerUnits(buyer.buyerId),
  ]);
  const [latest, ...older] = reports;
  // One line only makes sense for reports about the same thing.
  const steps = reports
    .filter((r) => r.projectId === latest?.projectId && r.unitId === latest?.unitId && r.currentProgressPercentage != null)
    .slice(0, 8)
    .reverse();
  const photo = units.find((u) => u.project.id === latest?.projectId)?.project.heroImageUrl ?? null;

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <PortalHeading title="Progress reports" lead="News from the site for the projects where you own a villa." />

      {!latest ? (
        <div className="soft-card">
          <EmptyState variant="first-run" title="No published reports yet" body="Check back after the next site visit." />
        </div>
      ) : (
        <>
          <div className="bento">
            <div className={steps.length > 1 ? "b6" : undefined}><ReportShot report={latest} photo={photo} /></div>
            {steps.length > 1 && (
              <div className="b6">
                <section className="soft-card">
                  <CardHead title={<>Built so <em>far</em></>} note="By report" />
                  <ValueLine
                    label="Built, by report"
                    points={steps.map((r) => ({
                      label: month(r.reportingPeriodEnd),
                      value: Number(r.currentProgressPercentage),
                      display: `${Math.round(Number(r.currentProgressPercentage))}%`,
                    }))}
                  />
                </section>
              </div>
            )}
          </div>
          {older.length > 0 && (
            <section className="portal-section">
              <CardHead title={<>Earlier <em>reports</em></>} />
              <div className="villa-grid">
                {older.map((r) => (
                  <Link key={r.id} href={`/buyer-portal/reports/${r.id}`} className="soft-card report-card">
                    <span className="d">{showDate(r.reportingPeriodEnd)}</span>
                    {r.currentProgressPercentage != null && <b className="p">{Math.round(Number(r.currentProgressPercentage))}%</b>}
                    <span className="t">{r.nextMilestone ?? "Construction update"}</span>
                    {r.worksCompletedSummary && <span className="x">{r.worksCompletedSummary}</span>}
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </BuyerShell>
  );
}
