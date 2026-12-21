import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { DevelopmentShell } from "@/components/development/development-shell";
import {
  DeletePhotoButton, DeletePunchButton, PunchDetailEditor, PunchPhotoUpload, PunchStatusButtons, PunchSyncBanner,
} from "@/components/development/punch-list/punch-client";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import { getPunchItem, punchOptions } from "@/lib/development/server/punch-list/punch-queries";
import { STATUS_LABEL } from "@/lib/development/punch-list/punch-pure";

export const metadata: Metadata = { title: "Snag · Development OS" };
export const dynamic = "force-dynamic";

export default async function PunchDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orgId = await requireOrgId();
  const viewerId = (await requireInternalUser()).appUser?.id ?? "";
  const data = await getPunchItem(orgId, id);
  if (!data) notFound();
  const opts = await punchOptions(orgId);
  const { item, photos } = data;
  const group = (k: string) => photos.filter((p) => p.kind === k);

  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb"><Link href="/development-os/punch-list">Punch list</Link> / <span>{item.code}</span></div>
          <h1>{item.description.length > 80 ? `${item.description.slice(0, 80)}…` : item.description}</h1>
          <p className="text-[13px] text-ink-3 mt-2">
            {item.project_name}{item.unit_label ? ` · ${item.unit_label}` : ""} · <HandoffBadge tone="soft">{STATUS_LABEL[item.status as keyof typeof STATUS_LABEL] ?? item.status}</HandoffBadge>
            {item.rejected_count > 0 ? ` · sent back ${item.rejected_count}x` : ""}
          </p>
          {item.rejection_reason && item.status === "open" && <p className="text-[12px] text-danger mt-1">Sent back: {item.rejection_reason}</p>}
        </div>
        <div className="flex items-center gap-2"><PunchStatusButtons id={item.id} status={item.status} viewerId={viewerId} /><DeletePunchButton id={item.id} /></div>
      </div>

      <div className="mb-3"><PunchSyncBanner viewerId={viewerId} /></div>
      <div className="label mb-2.5">Details</div>
      <Card padding="default"><PunchDetailEditor item={item} opts={opts} /></Card>

      <div className="label mt-6 mb-2.5">Photos</div>
      <Card padding="default">
        <PunchPhotoUpload itemId={item.id} viewerId={viewerId} />
        {(["before", "after"] as const).map((k) => (
          <div key={k} className="mt-4">
            <div className="text-[12px] text-ink-3 mb-1.5">{k === "before" ? "Before" : "After"} ({group(k).length})</div>
            {group(k).length === 0 ? <p className="text-[12px] text-ink-3">None yet.</p> : (
              <div className="flex flex-wrap gap-3">
                {group(k).map((p) => (
                  <div key={p.id} className="w-[160px]">
                    {p.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.url} alt={p.caption ?? p.file_name ?? "Snag photo"} className="w-[160px] h-[120px] object-cover rounded border border-line-soft" />
                    ) : (
                      <div className="w-[160px] h-[120px] rounded border border-line-soft flex items-center justify-center text-[11px] text-ink-3 text-center p-2">
                        {p.dry_run ? "Not stored (photo storage not configured)" : "Preview unavailable"}
                      </div>
                    )}
                    <div className="text-[11px] text-ink-3 truncate">{p.file_name}</div>
                    <DeletePhotoButton photoId={p.id} />
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </Card>
    </DevelopmentShell>
  );
}
