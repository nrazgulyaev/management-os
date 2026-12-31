import Link from "next/link";
import { DbStatusNotice } from "@/components/admin/db-status";
import { FigureStrip, StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { CalendarLinkRow, linkState, moment } from "@/components/integrations/calendar-link-rows";
import { ConflictRow } from "@/components/integrations/conflict-row";
import { SyncAllButton } from "@/components/integrations/sync-all-button";
import { ruleTime } from "@/components/integrations/words";
import { ruleAnchor } from "@/features/booking-automation/due";
import { listBookingAutomationRules } from "@/features/booking-automation/services";
import { listBookingConflicts, listCalendarFeeds } from "@/features/integrations/calendar-sync/services";
import { getLastRunByJobKey } from "@/features/jobs/services";
import { safeList } from "@/features/system/db-health";

export const metadata = { title: "Calendar links" };
export const dynamic = "force-dynamic";

export default async function IntegrationsHomePage() {
  const [feedsR, conflictsR, rulesR, lastRun] = await Promise.all([
    safeList("integrations.feeds", () => listCalendarFeeds()),
    safeList("integrations.conflicts", () => listBookingConflicts({ status: "open" })),
    safeList("integrations.rules", () => listBookingAutomationRules()),
    getLastRunByJobKey("calendar_sync_active_feeds").catch(() => null),
  ]);
  const feeds = feedsR.value.filter((f) => f.status !== "archived");
  const conflicts = conflictsR.value;
  const rules = rulesR.value;
  const good = feeds.filter((f) => linkState(f).tone === "ok").length;
  const broken = feeds.filter((f) => f.status === "error").length;
  const stays = feeds.reduce((s, f) => s + (f.eventCount ?? 0), 0);

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/bookings", label: "Bookings" }}
        title="Calendar links"
        lead="Taken dates from Airbnb, Booking.com and other calendars, copied here by themselves."
        actions={
          <>
            {feeds.length > 0 && <SyncAllButton />}
            <Link href="/dashboard/integrations/calendar-feeds" className="btn btn-accent">
              Manage links
            </Link>
          </>
        }
      />
      <DbStatusNotice />

      {feeds.length === 0 ? (
        <WorkEmpty photo="bali-coast" title="No calendar links yet" actions={<Link href="/dashboard/integrations/calendar-feeds" className="btn btn-primary">Add a link</Link>}>
          Copy the calendar address from Airbnb or Booking.com once. After that, a stay booked there closes the villa here.
        </WorkEmpty>
      ) : (
        <FigureStrip
          lead={{ label: "Links that work", value: `${good} of ${feeds.length}`, share: good / feeds.length, sub: lastRun ? `Last automatic check ${moment(lastRun.startedAt)}` : "No automatic check yet" }}
          rest={[
            { label: "Stays copied", value: stays, sub: "from other calendars" },
            { label: "Do not open", value: broken, sub: broken > 0 ? "check the address" : "none", tone: broken > 0 ? "danger" : undefined },
            { label: "Overlaps", value: conflicts.length, sub: conflicts.length > 0 ? "decide below" : "none", tone: conflicts.length > 0 ? "danger" : undefined },
          ]}
        />
      )}

      {conflicts.length > 0 && (
        <WorkCard title="Overlaps" count={conflicts.length} aside={<Link href="/dashboard/integrations/conflicts" className="btn btn-ghost btn-sm">All overlaps</Link>}>
          <ul className="stays overlaps">
            {conflicts.slice(0, 5).map((c) => (
              <ConflictRow key={c.id} conflict={c} />
            ))}
          </ul>
        </WorkCard>
      )}

      {feeds.length > 0 && (
        <WorkCard title="Links" count={feeds.length}>
          <ul className="stays feeds">
            {feeds.slice(0, 12).map((f) => (
              <CalendarLinkRow key={f.id} feed={f} />
            ))}
          </ul>
        </WorkCard>
      )}

      <WorkCard id="automation" title="Tasks made from bookings" count={rules.length > 0 ? rules.length : undefined} aside={<Link href="/dashboard/integrations/automation" className="btn btn-ghost btn-sm">Change the rules</Link>}>
        {rules.length === 0 ? (
          <p className="case-none">No rules yet. A rule makes a task by itself, for example a cleaning on the day of departure.</p>
        ) : (
          <ul className="rules">
            {rules.map((r) => (
              <li key={r.id}>
                <div>
                  <b>{r.ruleName}</b>
                  <small>
                    {ruleTime({ ...r, anchor: ruleAnchor(r) })}, {r.villaCode ?? "all villas"}
                  </small>
                </div>
                <StateDot tone={r.status === "active" ? "ok" : "quiet"}>{r.status === "active" ? "Works" : "On pause"}</StateDot>
              </li>
            ))}
          </ul>
        )}
      </WorkCard>
    </div>
  );
}
