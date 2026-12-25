import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { GlassStat, PortalHeading } from "@/components/layout/portal-page-header";
import { BuyerShell } from "@/components/buyer-portal/buyer-shell";
import {
  BuildCard, NextPayment, ReportShot, ScheduleCard, builtPct, handoverDate, paidPct, usd, villaPhoto,
} from "@/components/buyer-portal/villa-blocks";
import { CardHead } from "@/components/portal/portal-blocks";
import { getBuyerSession } from "@/lib/buyer-portal/session";
import { loadBuyerUnitDetail } from "@/lib/buyer-portal/units";
import { humanize, showDate } from "@/lib/display";
import { notFoundUnlessUuid } from "@/lib/route-params";

export const metadata: Metadata = { title: "Villa detail · Buyer Portal" };
export const dynamic = "force-dynamic";

const area = (v: number | null) => (v == null ? null : `${v.toLocaleString("en-US")} m²`);

export default async function BuyerUnitDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const buyer = await getBuyerSession();
  if (!buyer) redirect("/buyer-portal/login");

  // OWNERSHIP-SCOPED: null when this villa is not assigned to the signed-in
  // buyer (or not portal-visible). 404 keeps the villa id opaque.
  const detail = await loadBuyerUnitDetail(buyer.buyerId, id);
  if (!detail) notFound();

  const { unit, project, spec, latestReport, photos, money, assignment } = detail;
  const hero = villaPhoto(detail);
  const gallery = photos.filter((p) => p.url !== hero);
  const built = builtPct(detail);
  const handover = handoverDate(detail);

  const facts: [string, string | null][] = [
    ["Bedrooms", spec.bedrooms ? String(spec.bedrooms) : null],
    ["Bathrooms", spec.bathrooms != null ? String(spec.bathrooms) : null],
    ["Built area", area(spec.builtAreaSqm)],
    ["Land area", area(spec.landAreaSqm)],
    ["Pool", area(spec.poolAreaSqm)],
    ["View", spec.viewType ? humanize(spec.viewType) : null],
    ["Leasehold until", project.leaseholdUntil ? showDate(project.leaseholdUntil) : null],
    ["Contract value", money.hasContract ? usd(money.totalContractValueUsdMinor) : null],
  ];
  const shown = facts.filter((f): f is [string, string] => f[1] !== null);
  const history = [
    `Reserved ${showDate(assignment.assignedAt)}`,
    assignment.contractedAt && `contract signed ${showDate(assignment.contractedAt)}`,
    assignment.handedOverAt && `handed over ${showDate(assignment.handedOverAt)}`,
  ].filter(Boolean).join(", ");

  return (
    <BuyerShell buyerName={buyer.displayName} buyerCode={buyer.buyerCode}>
      <Link href="/buyer-portal/units" className="inline-flex min-h-[44px] items-center gap-1 text-sm text-ink-secondary hover:text-ink">
        <ArrowLeft className="h-4 w-4" strokeWidth={1.75} />
        My villas
      </Link>

      <PortalHeading
        photo="project-aerial"
        photoUrl={hero}
        title={unit.label}
        lead={[unit.unitCode !== unit.label && unit.unitCode, project.name, project.location, project.area !== project.location && project.area].filter(Boolean).join(", ")}
      >
        {built !== null && <GlassStat label="Built" value={`${built}%`} />}
        {money.milestoneCount > 0 && <GlassStat label="Paid" value={`${paidPct(money)}%`} />}
        {handover && <GlassStat label="Handover" value={showDate(handover)} />}
      </PortalHeading>

      <div className="bento">
        <div className="b8"><BuildCard unit={detail} /></div>
        <div className="b4"><NextPayment unit={detail} /></div>
        <div className={latestReport ? "b6" : undefined}><ScheduleCard unit={detail} /></div>
        {latestReport && <div className="b6"><ReportShot report={latestReport} photo={project.heroImageUrl} /></div>}
      </div>

      {shown.length > 0 && (
        <section className="soft-card">
          <CardHead title={<>About the <em>villa</em></>} note={project.concept ?? history} href="/buyer-portal/contract" link="Contract" />
          <dl className="spec-grid">
            {shown.map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          {project.concept && <p className="spec-note">{history}</p>}
        </section>
      )}

      {gallery.length > 0 && (
        <section className="portal-section">
          <CardHead title={<>Plans and <em>photos</em></>} note="Open one to see it in full size" />
          <div className="shot-grid">
            {gallery.map((p) => (
              <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer">
                <Image src={p.url} alt={p.caption ?? `${unit.label}, ${humanize(p.kind)}`} fill sizes="(max-width: 768px) 50vw, 33vw" unoptimized />
                <span>{p.caption ?? humanize(p.kind)}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </BuyerShell>
  );
}
