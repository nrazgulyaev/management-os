import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import {
  BuildCard, NextPayment, ReportShot, ScheduleCard, builtPct, handoverDate, paidPct, villaPhoto,
} from "@/components/buyer-portal/villa-blocks";
import { VillaCards } from "@/components/buyer-portal/villa-cards";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { listBuyerProgressReports } from "@/lib/buyer-portal/reports";
import { listBuyerUnits, nextInstallment } from "@/lib/buyer-portal/units";
import { CardHead } from "@/components/portal/portal-blocks";
import { showDate } from "@/lib/display";

export const metadata: Metadata = { title: "Dashboard · Buyer Portal" };
export const dynamic = "force-dynamic";

export default async function BuyerDashboard() {
  const buyer = await getBuyerSession();
  if (!buyer) redirect("/buyer-portal/login");

  // No RLS on the connection: both reads are scoped to this buyer.
  const [units, reports] = await Promise.all([
    listBuyerUnits(buyer.buyerId),
    listBuyerProgressReports(buyer.buyerId, 1),
  ]);

  // With several villas the first screen follows the one whose payment is due first.
  const due = (u: (typeof units)[number]) => nextInstallment(u.money.schedule)?.dueDate ?? "9999";
  const main = [...units].sort((a, b) => due(a).localeCompare(due(b)))[0];
  const built = main ? builtPct(main) : null;
  const handover = main ? handoverDate(main) : null;

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <PortalHeading
        photo="project-aerial"
        photoUrl={main ? villaPhoto(main) : null}
        title={`Welcome back, ${buyer.displayName.split(" ")[0]}`}
        lead={
          main
            ? units.length > 1
              ? `${units.length} villas are yours. ${main.unit.label} is the one with the next payment.`
              : `${main.unit.label}, ${main.project.name}, ${main.project.location}`
            : "Your villa appears here as soon as it is reserved in your name."
        }
      >
        {built !== null && <GlassStat label="Built" value={`${built}%`} />}
        {main && main.money.milestoneCount > 0 && <GlassStat label="Paid" value={`${paidPct(main.money)}%`} />}
        {handover && <GlassStat label="Handover" value={showDate(handover)} />}
      </PortalHeading>

      {main && (
        <div className="bento">
          <div className="b8"><BuildCard unit={main} href={`/buyer-portal/units/${main.unit.id}`} /></div>
          <div className="b4"><NextPayment unit={main} showVilla={units.length > 1} /></div>
          <div className={reports[0] ? "b6" : undefined}><ScheduleCard unit={main} /></div>
          {reports[0] && <div className="b6"><ReportShot report={reports[0]} photo={main.project.heroImageUrl} /></div>}
        </div>
      )}

      {units.length > 1 && (
        <section className="portal-section">
          <CardHead title={<>Your <em>villas</em></>} note="How far each one is" />
          <VillaCards units={units} />
        </section>
      )}
    </BuyerShell>
  );
}
