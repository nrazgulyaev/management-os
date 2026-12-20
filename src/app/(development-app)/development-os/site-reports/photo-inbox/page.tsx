import type { Metadata } from "next";
import Link from "next/link";
import { DevelopmentShell } from "@/components/development/development-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { PhotoInboxClient } from "@/components/development/site-reports/photo-inbox-client";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { listAttachOptions, listInboxPhotos } from "@/lib/development/server/photos/photo-queries";

export const metadata: Metadata = { title: "Photo inbox · Development OS" };
export const dynamic = "force-dynamic";

export default async function PhotoInboxPage() {
  await requireInternalUser();
  const orgId = await requireOrgId();
  const [photos, options] = await Promise.all([listInboxPhotos(orgId), listAttachOptions(orgId)]);
  return (
    <DevelopmentShell>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/development-os">Development OS</Link> / <Link href="/development-os/site-reports">Site reports</Link> / <span>Photo inbox</span>
          </div>
          <h1>Photo inbox</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[680px]">
            Quick photos taken on site without a report land here by project. File each one onto a draft or submitted site report, or onto a punch item, or delete it.
          </p>
        </div>
        <div className="actions">
          <Link href="/development-os/operations/site-reports/quick-photo" className="btn btn-secondary btn-sm">Capture photo</Link>
        </div>
      </div>
      {photos.length === 0 ? (
        <EmptyState title="Inbox is empty" description="Photos captured with Quick photo (no report) appear here once they have uploaded." />
      ) : (
        <PhotoInboxClient photos={photos} options={options} />
      )}
    </DevelopmentShell>
  );
}
