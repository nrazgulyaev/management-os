import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { NdaForm } from "@/components/data-room/nda-form";
import { RoomViewer } from "@/components/data-room/room-viewer";
import { openRoom } from "@/lib/development/server/data-room/data-room-access";
import { readRequestCtx } from "@/lib/esign/request-ctx";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Data room · ${name} Investor Portal`),
    robots: { index: false, follow: false },
  };
}
export const dynamic = "force-dynamic";

export default async function PortalDataRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const res = await openRoom({ kind: "investor", investorId: session.investorId, roomId: id }, await readRequestCtx());
  if (!res.ok) notFound();
  return (
    <PortalShell strings={strings} investorName={session.investorLegalName} investorCode={session.investorCode} pageTitle="Data room">
      <div className="flex flex-col gap-5">
        <header>
          <div className="label"><Link href="/investor-portal/data-room">Data room</Link></div>
          <h1 className="display mt-1.5 text-[26px] font-medium text-ink">{res.grant.room.name}</h1>
          {res.grant.room.projectName ? <p className="mt-1.5 text-[13.5px] text-ink-3">{res.grant.room.projectName}</p> : null}
          {res.grant.room.description ? <p className="mt-1.5 text-[13px] text-ink-2 max-w-[640px]">{res.grant.room.description}</p> : null}
        </header>
        {res.ndaRequired ? (
          <NdaForm ndaText={res.grant.room.ndaText} roomId={id} />
        ) : (
          <RoomViewer grant={res.grant} documents={res.documents} docHref={(docId, action) => `/api/investor-portal/data-room/${id}/documents/${docId}?action=${action}`} />
        )}
      </div>
    </PortalShell>
  );
}
