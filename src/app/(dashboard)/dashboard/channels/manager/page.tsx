import type { Metadata } from "next";
import Link from "next/link";
import { Kpi } from "@/components/dashboard/primitives";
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

export const metadata: Metadata = { title: "Channel manager" };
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

  return (
    <>
      <div className="page-header mb-0">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/channels">Channels</Link> / <span>Manager</span>
          </div>
          <h1>Channel manager</h1>
          <p className="text-[13.5px] text-ink-3 mt-2 max-w-[560px]">
            Send calendars and prices to connected channels, resolve bookings that
            overlap, and see how each connection is doing.
          </p>
        </div>
      </div>

      <ChannelSectionNav current="manager" />
      {delivery && <DeliveryBanner status={delivery} canWrite={canWrite} />}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-[18px] mb-[18px]">
        <Kpi label="villas in grid" value={String(grid.villas.length)} sub="active" />
        <Kpi
          label="open conflicts"
          value={platformConflicts ? String(conflicts.length + platformConflicts.length) : "?"}
          sub="double bookings"
          tone={conflicts.length + (platformConflicts?.length ?? 1) > 0 ? "warn" : undefined}
        />
        <Kpi
          label="connections failing"
          value={String(failing)}
          sub="need a retry"
          tone={failing > 0 ? "warn" : undefined}
        />
        <Kpi
          label="connections degraded"
          value={String(degraded)}
          sub="recent errors"
          tone={degraded > 0 ? "gold" : undefined}
        />
      </div>

      <DbStatusNotice />

      {(platformConflicts === null || platformConflicts.length > 0) && (
        <section className="mt-2 mb-8 ch-screen" id="double-bookings">
          <div className="section-heading mb-[18px]">
            <h2 className="text-[28px]">Double bookings to resolve{platformConflicts?.length ? ` · ${platformConflicts.length}` : ""}</h2>
          </div>
          {platformConflicts === null ? (
            <div className="ch-banner is-warn" role="alert">
              <span>The platform bookings could not be checked. Reload the page.</span>
            </div>
          ) : (
            <ChannelConflicts conflicts={platformConflicts} canWrite={canWrite} canCancel={canCancel} />
          )}
        </section>
      )}

      <section className="mt-2">
        <div className="section-heading mb-[18px]">
          <div className="label mb-1.5">(a) Calendar</div>
          <h2 className="text-[28px]">Free nights by villa</h2>
        </div>
        {db ? (
          <AriPushGrid data={grid} />
        ) : (
          <p className="text-sm text-ink-3">
            Connect a database to see the calendar.
          </p>
        )}
      </section>

      <section className="mt-10">
        <div className="section-heading mb-[18px]">
          <div className="label mb-1.5">(b) Conflicts</div>
          <h2 className="text-[28px]">
            Overlapping bookings in the calendar
            {conflicts.length ? ` · ${conflicts.length}` : ""}
          </h2>
        </div>
        <ConflictResolver conflicts={conflicts} />
      </section>

      <section className="mt-10">
        <div className="section-heading mb-[18px]">
          <div className="label mb-1.5">(c) Sync health</div>
          <h2 className="text-[28px]">Per-connection health &amp; retry</h2>
          <p className="text-[12.5px] text-ink-3 mt-1">
            Direct connections are on the <Link href="/dashboard/channels/status" className="underline">status page</Link>.
          </p>
        </div>
        <SyncHealth rows={health} />
      </section>
    </>
  );
}
