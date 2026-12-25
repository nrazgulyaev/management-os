import { ChannelName } from "@/components/channels/channel-mark";
import { showMoment } from "@/lib/display";
import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FeedStatusPill } from "@/components/integrations/feed-status-pill";
import { feedHealth } from "@/features/integrations/calendar-sync/sync-policy";
import { SyncAllButton } from "@/components/integrations/sync-all-button";
import { CalendarFeedAddButton } from "@/components/integrations/feed-add-button";
import { listCalendarFeeds } from "@/features/integrations/calendar-sync/services";
import { listIcalExportFeeds } from "@/features/integrations/calendar-export/services";
import { IcalExportManager } from "@/components/integrations/ical-export-manager";
import { listVillas } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { SettingsRowActions } from "@/components/dashboard/settings/settings-row-actions";
import { NoItemsYet } from "@/components/ui/primitives";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata = { title: "Calendar feeds" };
export const dynamic = "force-dynamic";

export default async function CalendarFeedsPage() {
  const [feeds, villas, channels, exportFeeds] = await Promise.all([
    listCalendarFeeds(),
    listVillas(),
    listBookingChannels(),
    listIcalExportFeeds(),
  ]);
  const villaOpts = villas.map((v) => ({ id: v.id, label: `${v.unitCode} · ${v.projectName ?? ""}` }));
  const channelOpts = channels.map((c) => ({ id: c.id, label: c.name }));
  return (
    <>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/integrations">Integrations</Link> / <span>Calendar feeds</span>
          </div>
          <h1>Calendar feeds</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[700px]">
            Two directions: import iCal/ICS feeds from Airbnb, Booking.com, Vrbo
            or any external calendar (each maps a villa to a booking channel),
            and export each villa&apos;s availability as a secret iCal URL the
            OTAs poll — so a booking here blocks the villa there.
          </p>
        </div>
        <div className="actions">
          <SyncAllButton />
          <CalendarFeedAddButton
            villas={villaOpts}
            channels={channelOpts}
            cancelHref="/dashboard/integrations/calendar-feeds"
          />
        </div>
      </div>

      <div className="flex flex-col gap-6 mt-[18px]">
        <DbStatusNotice />
        {/* ICAL-EXPORT-1 — outbound feeds (we serve; OTAs import). */}
        <IcalExportManager
          rows={exportFeeds.map((f) => ({
            villaId: f.villaId,
            villaLabel: f.villaLabel,
            tokenPrefix: f.tokenPrefix,
            lastAccessedAt: f.lastAccessedAt ? f.lastAccessedAt.toISOString() : null,
            accessCount: f.accessCount,
          }))}
        />
      {feeds.length === 0 ? (
        <NoItemsYet
          entityLabel="calendar feeds"
          description="Add an iCal/ICS feed from Airbnb, Booking.com, Vrbo, or any external calendar to sync bookings into the platform."
          addHref="/dashboard/integrations/calendar-feeds/new"
          addLabel="Add feed"
        />
      ) : (
        <div className="rounded-md border border-line-soft bg-surface overflow-hidden">
          <ul className="divide-y divide-line-soft">
            {feeds.map((f) => (
              <li key={f.id} className="p-4 flex items-start justify-between gap-3">
                <Link
                  href={`/dashboard/integrations/calendar-feeds/${f.id}`}
                  className="flex-1 min-w-0"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm text-ink font-medium">{f.feedName}</span>
                    <FeedStatusPill status={f.status} />
                    {f.channelName && <span className="text-[13px] text-ink-tertiary"><ChannelName name={f.channelName} /></span>}
                    <FeedHealthNote feed={f} />
                  </div>
                  <div className="text-[11px] text-ink-tertiary mt-0.5">
                    {f.villaCode ?? "—"}
                    {f.projectName ? ` · ${f.projectName}` : ""} · {f.eventCount} events ·{" "}
                    {f.lastSuccessAt
                      ? `last successful sync ${showMoment(f.lastSuccessAt)}`
                      : f.lastSyncedAt
                        ? `last attempt ${showMoment(f.lastSyncedAt)} · never succeeded`
                        : "never synced"}
                  </div>
                  {f.lastError && (
                    <div className={`text-[11px] mt-1 ${f.status === "error" ? "text-danger" : "text-warning"}`}>
                      {f.status === "error" ? "last error" : "warning"}: {f.lastError}
                    </div>
                  )}
                </Link>
                <SettingsRowActions
                  kind="calendar_feed"
                  row={{
                    id: f.id,
                    displayName: f.feedName,
                    detailHref: `/dashboard/integrations/calendar-feeds/${f.id}`,
                    values: {
                      villaId: f.villaId,
                      projectId: f.projectId ?? "",
                      bookingChannelId: f.bookingChannelId ?? "",
                      feedName: f.feedName,
                      feedUrl: f.feedUrl,
                      feedType: f.feedType,
                      syncIntervalMinutes: f.syncIntervalMinutes,
                    },
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </>
  );
}

/** CHANNEL-MANAGER-W1 — "stale" = no successful sync for two intervals. */
function FeedHealthNote({
  feed,
}: {
  feed: {
    status: string;
    lastSuccessAt: string | null;
    lastSyncedAt: string | null;
    syncIntervalMinutes: number;
  };
}) {
  const health = feedHealth(
    {
      status: feed.status,
      lastSuccessAt: feed.lastSuccessAt ? new Date(feed.lastSuccessAt) : null,
      lastSyncedAt: feed.lastSyncedAt ? new Date(feed.lastSyncedAt) : null,
      syncIntervalMinutes: feed.syncIntervalMinutes,
    },
    new Date(),
  );
  if (health === "stale") {
    return <span className="text-[11px] text-warning">stale — dates may be out of date</span>;
  }
  if (health === "never") {
    return <span className="text-[11px] text-ink-tertiary">not synced successfully yet</span>;
  }
  return null;
}
