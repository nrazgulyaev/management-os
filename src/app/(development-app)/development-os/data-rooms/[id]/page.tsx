import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DevelopmentShell } from "@/components/development/development-shell";
import { RoomManager } from "@/components/data-room/data-room-manage";
import { requireOrgId } from "@/features/auth/require-org";
import { getRoomDetail, getRoomPickers } from "@/lib/development/server/data-room/data-room";

export const metadata: Metadata = { title: "Data room · Development OS" };
export const dynamic = "force-dynamic";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export default async function DataRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const orgId = await requireOrgId();
  const [room, pickers] = await Promise.all([getRoomDetail(orgId, id), getRoomPickers(orgId)]);
  if (!room) notFound();
  const inRoom = new Set(room.documents.map((x) => x.documentId));
  return (
    <DevelopmentShell>
      <div className="page-header"><div className="left">
        <div className="crumb"><Link href="/development-os">Development OS</Link> / <Link href="/development-os/data-rooms">Data rooms</Link> / <span>{room.name}</span></div>
        <h1>{room.name}</h1>
        <p className="text-[13px] text-ink-3 mt-2">{room.projectName ?? ""}{room.status === "archived" ? " - archived (all access suspended)" : ""}</p>
      </div></div>
      <RoomManager
        room={{
          id: room.id, status: room.status, ndaRequired: room.ndaRequired, watermark: room.watermark,
          folders: room.folders,
          documents: room.documents.map((x) => ({ ...x, lastAt: iso(x.lastAt) })),
          grants: room.grants.map((g) => ({ ...g, expiresAt: iso(g.expiresAt), createdAt: g.createdAt.toISOString(), ndaAcceptedAt: iso(g.ndaAcceptedAt), lastAt: iso(g.lastAt) })),
          recentViews: room.recentViews.map((v) => ({ ...v, at: v.at.toISOString() })),
        }}
        investors={pickers.investors}
        prospects={pickers.prospects}
        linkable={pickers.documents.filter((x) => !inRoom.has(x.id))}
      />
    </DevelopmentShell>
  );
}
