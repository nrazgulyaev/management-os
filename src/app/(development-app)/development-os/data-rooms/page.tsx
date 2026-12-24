import { humanize } from "@/lib/display";
import type { Metadata } from "next";
import Link from "next/link";
import { DevelopmentShell } from "@/components/development/development-shell";
import { NewRoomForm } from "@/components/data-room/data-room-manage";
import { requireOrgId } from "@/features/auth/require-org";
import { safeQuery } from "@/lib/development/safe-query";
import { listRooms, getRoomPickers } from "@/lib/development/server/data-room/data-room";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Data rooms · Development OS" };
export const dynamic = "force-dynamic";

export default async function DataRoomsPage() {
  const orgId = await requireOrgId();
  const [rooms, pickers] = await Promise.all([
    safeQuery("data-rooms.list", listRooms(orgId), []),
    safeQuery("data-rooms.pickers", getRoomPickers(orgId), { projects: [], investors: [], prospects: [], documents: [] }),
  ]);
  return (
    <DevelopmentShell>
      <div className="page-header"><div className="left">
        <div className="crumb"><Link href="/development-os">Development OS</Link> / <span>Data rooms</span></div>
        <h1>Data rooms</h1>
        <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
          Share project documents with investors and prospects behind a confidentiality acknowledgement. Files are only served through
          short-lived signed links, every open and download is logged, and you can revoke access instantly.
        </p>
      </div></div>
      <div className="flex flex-col gap-6">
        <NewRoomForm projects={pickers.projects} />
        <section className="card p-0 overflow-x-auto">
          {rooms.length === 0 ? <div className="p-6 text-[13px] text-ink-3">No data rooms yet.</div> : (
            <table className="data w-full text-[13px]">
              <thead><tr><th className="text-left">Room</th><th className="text-left">Project</th><th className="text-right">Documents</th><th className="text-right">Active grants</th><th className="text-left">Last viewed</th><th className="text-left">Status</th></tr></thead>
              <tbody>
                {rooms.map((r) => (
                  <tr key={r.id}>
                    <td className="row-title"><Link className="underline" href={`/development-os/data-rooms/${r.id}`}>{r.name}</Link></td>
                    <td>{r.projectName ?? "-"}</td><td className="text-right num">{r.docCount}</td><td className="text-right num">{r.grantCount}</td>
                    <td>{r.lastViewAt ? formatDate(r.lastViewAt, "short") : "Never"}</td><td>{humanize(r.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </DevelopmentShell>
  );
}
