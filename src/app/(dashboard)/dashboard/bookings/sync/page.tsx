import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { CalendarLinkRow, linkState, moment } from "@/components/integrations/calendar-link-rows";
import { CalendarFeedAddButton } from "@/components/integrations/feed-add-button";
import { SyncAllButton } from "@/components/integrations/sync-all-button";
import { listBookingChannels } from "@/features/channels/services";
import { listCalendarFeeds } from "@/features/integrations/calendar-sync/services";
import { listVillas } from "@/features/villas/services";

export const metadata = { title: "Stays from the platforms" };
export const dynamic = "force-dynamic";

export default async function BookingsSyncPage() {
  const [feeds, villas, channels] = await Promise.all([listCalendarFeeds(), listVillas(), listBookingChannels()]);
  const now = new Date();
  const live = feeds.filter((f) => f.status !== "archived");
  const states = live.map((f) => linkState(f, now));
  const good = states.filter((s) => s.tone === "ok").length;
  const broken = live.filter((_, i) => states[i]!.tone === "danger" || states[i]!.tone === "warn");
  const rest = live.filter((f) => !broken.includes(f));
  const last = live
    .flatMap((f) => f.lastSuccessAt ?? [])
    .sort()
    .at(-1);
  const add = (
    <CalendarFeedAddButton
      villas={villas.map((v) => ({ id: v.id, label: [v.unitCode, v.projectName].filter(Boolean).join(", ") }))}
      channels={channels.map((c) => ({ id: c.id, label: c.name }))}
      cancelHref="/dashboard/bookings/sync"
    />
  );

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Stays from the platforms"
        lead="Stays from Airbnb, Booking.com and other calendars come here by themselves and close the dates of the villa."
        actions={
          live.length > 0 && (
            <>
              <SyncAllButton />
              {add}
            </>
          )
        }
      />
      <DbStatusNotice />
      {live.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="Connect the first calendar" actions={add}>
          Copy the calendar address from Airbnb, Booking.com or Vrbo and add it here. New stays then close the dates of the villa by themselves.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Calendars that work", value: `${good} of ${live.length}`, share: good / live.length, sub: broken.length ? "the rest need a look" : "all are up to date" }}
            rest={[
              { label: "Need a look", value: broken.length, sub: broken.length ? "their stays may be missing here" : "nothing is broken", tone: broken.length ? "danger" : undefined },
              { label: "Stays that came in", value: live.reduce((n, f) => n + f.eventCount, 0), sub: "from all calendars" },
              { label: "Last read", value: last ? moment(last) : "Never", sub: "Bali time" },
            ]}
          />
          {broken.length > 0 && (
            <WorkCard title="Need a look" count={broken.length} note="Open the calendar and check its address">
              <ul className="stays feeds">
                {broken.map((f) => (
                  <CalendarLinkRow key={f.id} feed={f} />
                ))}
              </ul>
            </WorkCard>
          )}
          {rest.length > 0 && (
            <WorkCard title={broken.length ? "The rest" : "Calendars"} count={rest.length}>
              <ul className="stays feeds">
                {rest.map((f) => (
                  <CalendarLinkRow key={f.id} feed={f} />
                ))}
              </ul>
            </WorkCard>
          )}
        </>
      )}
      <WorkLinks label="Next to it" links={[{ href: "/dashboard/integrations/calendar-feeds", label: "All calendar links, in and out" }, { href: "/dashboard/integrations/conflicts", label: "Double bookings" }]} />
    </div>
  );
}
