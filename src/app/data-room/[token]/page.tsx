import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NdaForm } from "@/components/data-room/nda-form";
import { RoomViewer } from "@/components/data-room/room-viewer";
import { openRoom } from "@/lib/development/server/data-room/data-room-access";
import { readRequestCtx } from "@/lib/esign/request-ctx";

/** Public, token-gated data room for prospects without a portal login. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Data room", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PublicDataRoomPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const res = await openRoom({ kind: "token", token }, await readRequestCtx());
  if (!res.ok && res.reason === "not_found") notFound();
  if (!res.ok) {
    const msg = res.reason === "revoked" ? "Access to this data room has been revoked." : res.reason === "expired" ? "This link has expired." : "This data room is closed.";
    return (
      <main className="min-h-screen bg-canvas flex items-center justify-center px-5 py-16">
        <div className="max-w-md w-full rounded-2xl border border-line-soft bg-surface p-8 flex flex-col gap-3">
          <h1 className="text-xl font-semibold text-ink">Data room unavailable</h1>
          <p className="text-ink-2 text-sm">{msg} Contact the sender for a new link.</p>
        </div>
      </main>
    );
  }
  return (
    <main className="min-h-screen bg-canvas px-5 py-10">
      <div className="mx-auto max-w-3xl flex flex-col gap-5">
        {res.grant.room.projectName ? <div className="text-xs uppercase tracking-[0.18em] text-ink-3">{res.grant.room.projectName}</div> : null}
        <h1 className="text-2xl font-semibold text-ink">{res.grant.room.name}</h1>
        {res.grant.room.description ? <p className="text-[13px] text-ink-2">{res.grant.room.description}</p> : null}
        {res.ndaRequired ? (
          <NdaForm ndaText={res.grant.room.ndaText} token={token} />
        ) : (
          <RoomViewer grant={res.grant} documents={res.documents} docHref={(docId, action) => `/api/data-room/${token}/documents/${docId}?action=${action}`} />
        )}
      </div>
    </main>
  );
}
