import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, Kpi } from "@/components/dashboard/primitives";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FeedStatusPill } from "@/components/integrations/feed-status-pill";
import { SyncAllButton } from "@/components/integrations/sync-all-button";
import { CalendarFeedAddButton } from "@/components/integrations/feed-add-button";
import { listCalendarFeeds } from "@/features/integrations/calendar-sync/services";
import { listVillas } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { APP_TIME_ZONE } from "@/lib/timezone";

export const metadata = { title: "Bookings · Sync" };
export const dynamic = "force-dynamic";

type Feed = Awaited<ReturnType<typeof listCalendarFeeds>>[number];

/** The latest attempt failed: an error newer than the last success. */
function needsAttention(f: Feed): boolean {
  if (f.status === "error") return true;
  if (f.status !== "active" || !f.lastErrorAt) return false;
  return !f.lastSuccessAt || f.lastErrorAt > f.lastSuccessAt;
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: APP_TIME_ZONE });
}

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: APP_TIME_ZONE });
}

export default async function BookingsSyncPage() {
  const [feeds, villas, channels] = await Promise.all([
    listCalendarFeeds(),
    listVillas(),
    listBookingChannels(),
  ]);
  const villaOpts = villas.map((v) => ({
    id: v.id,
    label: `${v.unitCode} · ${v.projectName ?? ""}`,
  }));
  const channelOpts = channels.map((c) => ({ id: c.id, label: c.name }));
  const active = feeds.filter((f) => f.status === "active");
  const failing = feeds.filter(needsAttention);
  const imported = feeds.reduce((n, f) => n + f.eventCount, 0);
  const lastSync = feeds
    .map((f) => f.lastSyncedAt)
    .filter((d): d is string => d !== null)
    .sort()
    .at(-1);
  const addFeed = (
    <CalendarFeedAddButton
      villas={villaOpts}
      channels={channelOpts}
      cancelHref="/dashboard/bookings/sync"
    />
  );

  return (
    <div className="flex flex-col gap-7">
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard/bookings">Bookings</Link> / <span>Sync</span>
          </div>
          <h1>Channel sync</h1>
          <p>
            Bookings from Airbnb, Booking.com and other calendars arrive here on
            their own. Open a feed to change it or see what came in.
          </p>
        </div>
        {feeds.length > 0 && (
          <div className="actions">
            <SyncAllButton />
            {addFeed}
          </div>
        )}
      </div>
      <DbStatusNotice />
      {feeds.length === 0 ? (
        <Card padding="none">
          <EmptyState
            variant="first-run"
            title="Connect your first calendar"
            body="Paste the calendar link from Airbnb, Booking.com or VRBO. New bookings then block the villa's dates here automatically."
            actions={addFeed}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Kpi label="Calendars connected" value={feeds.length} sub={`${active.length} active`} />
            <Kpi
              label="Need attention"
              value={failing.length}
              sub={failing.length === 0 ? "every active feed is healthy" : "last sync failed"}
              tone={failing.length > 0 ? "warn" : undefined}
            />
            <Kpi label="Calendar entries" value={imported} sub="across all feeds" />
            <Kpi
              label="Last sync"
              value={lastSync ? day(lastSync) : "—"}
              sub={lastSync ? `at ${time(lastSync)}` : "not run yet"}
            />
          </div>
          <Card padding="none" overflowHidden>
            <ul className="divide-y divide-line-soft">
              {feeds.map((f) => (
                <li key={f.id}>
                  <Link
                    href={`/dashboard/integrations/calendar-feeds/${f.id}`}
                    className="flex flex-wrap items-center gap-x-5 gap-y-2 px-[22px] py-[18px] transition-colors hover:bg-[var(--t-hover)]"
                  >
                    <span
                      aria-hidden
                      className="grid h-11 w-11 flex-none place-items-center rounded-[14px] bg-accent-weak font-display text-[19px] text-accent"
                    >
                      {(f.channelName ?? f.feedName).charAt(0).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 basis-[220px]">
                      <span className="block truncate text-[15px] font-medium text-ink">{f.feedName}</span>
                      <span className="mt-0.5 block truncate text-[13px] text-ink-tertiary">
                        {[f.villaCode, f.projectName].filter(Boolean).join(" · ") || "No villa linked"}
                      </span>
                      {needsAttention(f) && f.lastError && (
                        <span className="mt-1 block text-[13px] text-danger">{f.lastError}</span>
                      )}
                    </span>
                    <span className="text-[13px] text-ink-secondary sm:w-[110px]">
                      {f.eventCount} {f.eventCount === 1 ? "entry" : "entries"}
                    </span>
                    <span className="text-[13px] text-ink-secondary sm:w-[170px]">
                      {f.lastSyncedAt ? `${day(f.lastSyncedAt)}, ${time(f.lastSyncedAt)}` : "Never synced"}
                    </span>
                    <span className="sm:w-[86px]">
                      <FeedStatusPill status={f.status} />
                    </span>
                    <ChevronRight className="hidden h-4 w-4 text-ink-tertiary sm:block" strokeWidth={1.75} />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
