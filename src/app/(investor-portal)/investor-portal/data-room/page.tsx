import { brandedPageTitle } from "@/lib/branding/portal-metadata";
import { getViewerOrgBranding } from "@/lib/branding/branding-queries";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getInvestorSession } from "@/lib/investor-portal/session";
import { getPortalStrings } from "@/lib/investor-portal/translations";
import { PortalShell } from "@/components/investor-portal/portal-shell";
import { listRoomsForInvestor } from "@/lib/development/server/data-room/data-room-access";
import { formatDate } from "@/lib/utils";

export async function generateMetadata(): Promise<Metadata> {
  return {
    ...brandedPageTitle(await getViewerOrgBranding(), (name) => `Data room · ${name} Investor Portal`),
  };
}
export const dynamic = "force-dynamic";

export default async function PortalDataRoomsPage() {
  const session = await getInvestorSession();
  if (!session) redirect("/investor-portal/login");
  const strings = getPortalStrings(session.reportingLanguage);
  const rooms = await listRoomsForInvestor(session.investorId);
  return (
    <PortalShell strings={strings} investorName={session.investorLegalName} investorCode={session.investorCode} pageTitle="Data room">
      <div className="page-header"><div className="left"><h1>Data room</h1>
        <p className="text-[13px] text-ink-3 mt-2">Confidential project documents shared with you. Every open and download is recorded.</p></div></div>
      {rooms.length === 0 ? (
        <div className="card p-6 text-[13px] text-ink-3">No data rooms have been shared with you.</div>
      ) : (
        <section className="card p-0 overflow-x-auto">
          <table className="data w-full text-[13px]">
            <thead><tr><th className="text-left">Room</th><th className="text-left">Project</th><th className="text-right">Documents</th><th className="text-left">Terms</th><th className="text-left">Access until</th></tr></thead>
            <tbody>
              {rooms.map((r) => (
                <tr key={r.roomId}>
                  <td className="row-title"><Link className="underline" href={`/investor-portal/data-room/${r.roomId}`}>{r.name}</Link></td>
                  <td>{r.projectName ?? "-"}</td>
                  <td className="text-right num">{r.docCount}</td>
                  <td>{r.ndaRequired ? (r.ndaAccepted ? "Accepted" : "Acceptance needed") : "None"}</td>
                  <td>{r.expiresAt ? formatDate(r.expiresAt, "short") : "No expiry"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </PortalShell>
  );
}
