import { redirect } from "next/navigation";
import { PortalHeading } from "@/components/layout/portal-page-header";
import { getCurrentInvestorContext } from "@/features/investor-portal/investor-context";
import { getConstructionProgress } from "@/features/investor-portal/investor-portal-queries";
import { showDate } from "@/lib/display";

export const metadata = { title: "Construction" };
export const dynamic = "force-dynamic";

export default async function ConstructionPage() {
  const ctx = await getCurrentInvestorContext();
  if (!ctx) redirect("/no-product-access?from=investor-portal");
  const rows = await getConstructionProgress(ctx.investorId).catch(() => []);

  return (
    <div className="flex flex-col gap-5">
      <PortalHeading title="Construction progress" lead="How far each of your projects is, and what the site team has reported." />
      {rows.length === 0 ? (
        <section className="soft-card"><p className="empty-note">No construction activity yet.</p></section>
      ) : (
        rows.map((r) => (
          <section key={r.projectId} className="soft-card build-card">
            <div className="pic" style={{ backgroundImage: `url(${JSON.stringify(r.photoUrl ?? "/os/project-aerial.webp")})` }} />
            <div className="txt">
              <h2>{r.projectName}</h2>
              {r.progressPct !== null ? (
                <>
                  <p className="big"><b>{r.progressPct}%</b> built</p>
                  <div className="bar" aria-hidden><i style={{ width: `${r.progressPct}%` }} /></div>
                </>
              ) : (
                <p className="big">Work has not been planned yet</p>
              )}
              <dl>
                <div>
                  <dt>Next stage</dt>
                  <dd>{r.nextMilestone ? r.nextMilestone.name : "Not set"}</dd>
                  {r.nextMilestone && <small>{showDate(r.nextMilestone.date)}</small>}
                </div>
                <div>
                  <dt>Handover</dt>
                  <dd>{r.handoverDate ? showDate(r.handoverDate) : "Not set"}</dd>
                </div>
                <div>
                  <dt>Site reports</dt>
                  <dd>{r.siteReportsCount}</dd>
                  {r.latestReportDate && <small>last on {showDate(r.latestReportDate)}</small>}
                </div>
                <div>
                  <dt>Quality remarks</dt>
                  <dd>{r.qaInspectionsCount}</dd>
                </div>
              </dl>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
