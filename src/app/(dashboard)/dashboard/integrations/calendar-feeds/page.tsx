import { DbStatusNotice } from "@/components/admin/db-status";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { CalendarLinkRow } from "@/components/integrations/calendar-link-rows";
import { SyncAllButton } from "@/components/integrations/sync-all-button";
import { CalendarFeedAddButton } from "@/components/integrations/feed-add-button";
import { listCalendarFeeds } from "@/features/integrations/calendar-sync/services";
import { listIcalExportFeeds } from "@/features/integrations/calendar-export/services";
import { IcalExportManager } from "@/components/integrations/ical-export-manager";
import { listVillas } from "@/features/villas/services";
import { listBookingChannels } from "@/features/channels/services";
import { SettingsRowActions } from "@/components/dashboard/settings/settings-row-actions";
import { NoItemsYet } from "@/components/ui/primitives";

export const metadata = { title: "Manage calendar links" };
export const dynamic = "force-dynamic";

export default async function CalendarFeedsPage() {
  const [feeds, villas, channels, exportFeeds] = await Promise.all([
    listCalendarFeeds(),
    listVillas(),
    listBookingChannels(),
    listIcalExportFeeds(),
  ]);
  const villaOpts = villas.map((v) => ({ id: v.id, label: [v.unitCode, v.projectName].filter(Boolean).join(", ") }));
  const channelOpts = channels.map((c) => ({ id: c.id, label: c.name }));
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/integrations", label: "Calendar links" }}
        title="Manage links"
        lead="Dates go both ways: stays from the platforms come here, and dates taken here go to the platforms."
        actions={
          <>
            {feeds.length > 0 && <SyncAllButton />}
            <CalendarFeedAddButton villas={villaOpts} channels={channelOpts} cancelHref="/dashboard/integrations/calendar-feeds" />
          </>
        }
      />
      <DbStatusNotice />

      <WorkCard title="Coming in" count={feeds.length > 0 ? feeds.length : undefined} note="Stays from Airbnb, Booking.com and other calendars">
        {feeds.length === 0 ? (
          <NoItemsYet
            entityLabel="calendar links"
            description="Copy the calendar address from Airbnb, Booking.com or Vrbo and add it here."
            addHref="/dashboard/integrations/calendar-feeds/new"
            addLabel="Add a link"
          />
        ) : (
          <ul className="stays feeds">
            {feeds.map((f) => (
              <CalendarLinkRow
                key={f.id}
                feed={f}
                menu={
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
                }
              />
            ))}
          </ul>
        )}
      </WorkCard>

      <WorkCard title="Going out" note="Each villa has a secret address with its taken dates and no guest names">
        <IcalExportManager
          rows={exportFeeds.map((f) => ({
            villaId: f.villaId,
            villaLabel: f.villaLabel,
            tokenPrefix: f.tokenPrefix,
            lastAccessedAt: f.lastAccessedAt ? f.lastAccessedAt.toISOString() : null,
            accessCount: f.accessCount,
          }))}
        />
      </WorkCard>
    </div>
  );
}
