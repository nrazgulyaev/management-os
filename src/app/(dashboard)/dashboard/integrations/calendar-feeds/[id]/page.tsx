import { notFound } from "next/navigation";
import { FigureStrip, StateDot, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { linkState, moment } from "@/components/integrations/calendar-link-rows";
import { EventRows } from "@/components/integrations/event-rows";
import { FeedActions } from "@/components/integrations/feed-actions";
import { CopyFieldButton } from "@/components/villas/copy-field-button";
import { getCalendarFeedById, listCalendarEvents } from "@/features/integrations/calendar-sync/services";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Calendar link" };
export const dynamic = "force-dynamic";

export default async function CalendarFeedDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  notFoundUnlessUuid(id);
  const feed = await getCalendarFeedById(id);
  if (!feed) notFound();
  const events = await listCalendarEvents({ feedId: id, limit: 200 });
  const today = baliDate();
  const ahead = events.filter((e) => e.checkOut >= today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const past = events.filter((e) => e.checkOut < today).sort((a, b) => b.checkIn.localeCompare(a.checkIn));
  const state = linkState(feed);

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/integrations/calendar-feeds", label: "Manage links" }} title={feed.feedName} lead={[feed.villaCode, feed.projectName, feed.channelName].filter(Boolean).join(", ")} actions={<FeedActions id={feed.id} status={feed.status} />} />
      <FigureStrip
        lead={{ label: "The link", value: state.label, sub: feed.lastSuccessAt ? `read ${moment(feed.lastSuccessAt)}` : "never read" }}
        rest={[
          { label: "Stays in it", value: feed.eventCount, sub: `${ahead.length} ahead` },
          { label: "We read it every", value: feed.syncIntervalMinutes < 60 ? `${feed.syncIntervalMinutes} min` : `${+(feed.syncIntervalMinutes / 60).toFixed(1)} h` },
          { label: "Last try", value: feed.lastSyncedAt ? moment(feed.lastSyncedAt) : "Never", tone: feed.lastError ? "danger" : undefined },
        ]}
      />
      <WorkCard title="Address of the calendar" note="Only the team sees it">
        <ul className="stays launch">
          <li>
            <div className="who">
              <b>{feed.channelName ?? "Calendar"}</b>
            </div>
            <div className="said">
              {feed.feedUrl}
              {feed.lastError && <small className="text-danger">{feed.lastError}</small>}
            </div>
            <StateDot tone={state.tone}>{state.label}</StateDot>
            <div className="acts">
              <CopyFieldButton label="the address" value={feed.feedUrl} />
            </div>
          </li>
        </ul>
      </WorkCard>
      <WorkCard title="Stays ahead" count={ahead.length || undefined}>
        {ahead.length === 0 ? <p className="case-none">None in this calendar. Press “Read it now” to look again.</p> : <EventRows events={ahead} named={false} />}
      </WorkCard>
      {past.length > 0 && (
        <WorkCard title="Past" count={past.length}>
          <EventRows events={past.slice(0, 30)} named={false} />
        </WorkCard>
      )}
    </div>
  );
}
