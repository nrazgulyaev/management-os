import * as React from "react";
import Link from "next/link";
import { ChannelMark } from "@/components/channels/channel-mark";
import { StateDot, type Tone } from "@/components/dashboard/work-page";
import { feedHealth } from "@/features/integrations/calendar-sync/sync-policy";
import type { CalendarFeedRow } from "@/features/integrations/calendar-sync/services";
import { baliDate, stayDay } from "@/lib/stay-dates";

/** "29 Dec, 14:05" in Bali time. */
export function moment(iso: string): string {
  const at = new Date(iso);
  return `${stayDay(baliDate(at))}, ${new Date(at.getTime() + 8 * 3600_000).toISOString().slice(11, 16)}`;
}

const every = (minutes: number) => (minutes >= 60 ? `every ${minutes === 60 ? "hour" : `${Math.round(minutes / 60)} hours`}` : `every ${minutes} minutes`);

/** A link counts as good only while it was read within its last two turns. */
export function linkState(feed: CalendarFeedRow, now = new Date()): { tone: Tone; label: string } {
  if (feed.status === "error") return { tone: "danger", label: "Does not open" };
  if (feed.status === "paused") return { tone: "quiet", label: "Paused" };
  if (feed.status === "archived") return { tone: "quiet", label: "Put away" };
  const health = feedHealth(
    {
      status: feed.status,
      lastSuccessAt: feed.lastSuccessAt ? new Date(feed.lastSuccessAt) : null,
      lastSyncedAt: feed.lastSyncedAt ? new Date(feed.lastSyncedAt) : null,
      syncIntervalMinutes: feed.syncIntervalMinutes,
    },
    now,
  );
  if (health === "stale") return { tone: "warn", label: "Out of date" };
  if (health === "never") return { tone: "warn", label: "Not read yet" };
  return { tone: "ok", label: "Works" };
}

export function CalendarLinkRow({ feed, menu }: { feed: CalendarFeedRow; menu?: React.ReactNode }) {
  const state = linkState(feed);
  return (
    <li data-past={feed.status === "archived" || undefined}>
      <span className="app" aria-hidden>
        <ChannelMark channel={feed.channelName} name={feed.channelName ?? "Calendar"} />
      </span>
      <div className="who">
        <Link href={`/dashboard/integrations/calendar-feeds/${feed.id}`}>{feed.feedName}</Link>
        <small>{[feed.villaCode, feed.channelName].filter(Boolean).join(", ")}</small>
      </div>
      <div className="when">
        <b>{feed.lastSuccessAt ? `Read ${moment(feed.lastSuccessAt)}` : "Never read"}</b>
        <small className={feed.lastError ? "text-danger" : undefined}>
          {feed.lastError ?? `${feed.eventCount} ${feed.eventCount === 1 ? "stay" : "stays"}, ${every(feed.syncIntervalMinutes)}`}
        </small>
      </div>
      <StateDot tone={state.tone}>{state.label}</StateDot>
      {menu && <div className="menu">{menu}</div>}
    </li>
  );
}
