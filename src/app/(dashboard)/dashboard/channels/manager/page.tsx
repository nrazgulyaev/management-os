import type { Metadata } from "next";
import Link from "next/link";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { Forbidden } from "@/components/ui/state";
import { DbStatusNotice } from "@/components/admin/db-status";
import { getDb } from "@/lib/db/client";
import { canManageEntity, getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { getDeliveryStatus, listChannelConflicts } from "@/features/channels/delivery-queries";
import { ChannelConflicts } from "./_channel-conflicts";
import { safeQuery } from "@/lib/development/safe-query";
import { DeliveryBanner } from "../_delivery-banner";
import { ChannelSectionNav } from "../_section-nav";
import {
  getAriPushGrid,
  detectDoubleBookings,
  listConnectionSyncHealth,
} from "@/features/channels/manager";
import { AriPushGrid } from "./_ari-grid";
import { ConflictResolver } from "./_conflict-resolver";
import { SyncHealth } from "./_sync-health";

export const metadata: Metadata = { title: "Calendar and conflicts" };
export const dynamic = "force-dynamic";

export default async function ChannelManagerPage() {
  const ctx = await getCurrentUserContext();
  if (!hasPermission(ctx, "channels.read")) {
    return (
      <Forbidden
        title="Channel manager is restricted"
        reason="Ask an administrator for the channels.read permission to view ARI pushes, conflicts and sync health."
      />
    );
  }

  const db = getDb();
  const [platformConflicts, canCancel, delivery, canWrite, grid, conflicts, health] = await Promise.all([
    // Null: could not be read, which must not look like "no conflicts".
    safeQuery("channels.conflicts", listChannelConflicts(), null, 8000),
    canManageEntity("booking"),
    safeQuery("channels.status", getDeliveryStatus(), null, 8000),
    canManageEntity("channel"),
    getAriPushGrid({ days: 14 }).catch(() => ({
      dates: [],
      villas: [],
      channelKeys: [],
      anchor: "",
    })),
    detectDoubleBookings().catch(() => []),
    listConnectionSyncHealth().catch(() => []),
  ]);

  const failing = health.filter((h) => h.health === "down").length;
  const degraded = health.filter((h) => h.health === "warn").length;

  const clashes = conflicts.length + (platformConflicts?.length ?? 0);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/channels", label: "Channels" }} title="Calendar and conflicts" lead="Free nights on every channel, bookings that overlap, and how each link is doing." />
      <ChannelSectionNav current="manager" />
      {delivery && <DeliveryBanner status={delivery} canWrite={canWrite} />}
      <DbStatusNotice />

      <FigureStrip
        lead={{
          label: "Double bookings",
          value: platformConflicts ? clashes : "Not checked",
          sub: !platformConflicts ? "The platforms could not be checked" : clashes > 0 ? "Decide which booking stays" : "No two bookings overlap",
        }}
        rest={[
          { label: "Villas in the calendar", value: grid.villas.length, sub: "all in use" },
          { label: "Links that stopped", value: failing, sub: failing > 0 ? "send again below" : "none", tone: failing > 0 ? "danger" : undefined },
          { label: "Links with errors", value: degraded, sub: degraded > 0 ? "worked, but not every time" : "none", tone: degraded > 0 ? "danger" : undefined },
        ]}
      />

      {(platformConflicts === null || platformConflicts.length > 0) && (
        <WorkCard id="double-bookings" title="Double bookings from the platforms" count={platformConflicts?.length}>
          <div className="ch-screen">
            {platformConflicts === null ? (
              <div className="ch-banner is-warn" role="alert">
                <span>The platform bookings could not be checked. Reload the page.</span>
              </div>
            ) : (
              <ChannelConflicts conflicts={platformConflicts} canWrite={canWrite} canCancel={canCancel} />
            )}
          </div>
        </WorkCard>
      )}
      {conflicts.length > 0 && (
        <WorkCard title="Overlapping bookings" count={conflicts.length}>
          <ConflictResolver conflicts={conflicts} />
        </WorkCard>
      )}

      <WorkCard title="Free nights by villa">
        {db ? <AriPushGrid data={grid} /> : <p className="case-none">The calendar appears once the database is connected.</p>}
      </WorkCard>

      <WorkCard title="Links" count={health.length > 0 ? health.length : undefined} aside={<Link href="/dashboard/channels/status" className="btn btn-ghost btn-sm">Direct connections</Link>}>
        {health.length === 0 ? <p className="case-none">No villa is linked to a channel yet.</p> : <SyncHealth rows={health} />}
      </WorkCard>
    </div>
  );
}
