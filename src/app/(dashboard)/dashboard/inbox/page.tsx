import Link from "next/link";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { ChannelMark } from "@/components/channels/channel-mark";
import { StateDot, WorkCard, WorkEmpty, WorkHead } from "@/components/dashboard/work-page";
import { InboxFilters } from "@/components/inbox/inbox-filters";
import { talkState } from "@/components/inbox/words";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { inboxAccess } from "@/features/inbox/inbox-access";
import { countByChannel, filterInbox, type InboxFilters as Filters, type InboxStatus } from "@/features/inbox/inbox-pure";
import { listInbox } from "@/features/inbox/inbox-queries";
import { CHANNEL_LABEL } from "@/features/inbox/inbox-reply";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { baliDate, stayDay, stayMoment } from "@/lib/stay-dates";
import { ConversationPane, InboxAutoRefresh } from "./_inbox-client";

export const metadata = { title: "Inbox" };
export const dynamic = "force-dynamic";

type SP = { channel?: string; assignee?: string; unread?: string; villa?: string; status?: string; c?: string };

const SHOW: { key: InboxStatus | "all"; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "snoozed", label: "Later" },
  { key: "closed", label: "Closed" },
  { key: "all", label: "All" },
];

function href(sp: SP, patch: Partial<SP>): string {
  const q = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
  return `/dashboard/inbox${q.size ? `?${q}` : ""}`;
}

/** Written on our own pages: there is no app to show, so the person is shown. */
const OURS = new Set(["owner", "concierge", "direct_booking"]);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** Today only the hour matters, before that only the day. */
const short = (d: Date | null) => (!d ? "" : baliDate(d) === baliDate() ? stayMoment(d).split(", ")[1] : stayDay(baliDate(d)));

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await getCurrentUserContext();
  const access = await inboxAccess();
  if (!access.isInternal) {
    return <Forbidden title="Only for the team" reason="The inbox is for people who work here." homeHref="/dashboard" homeLabel="Home" />;
  }
  const sp = await searchParams;
  const org = await requireOrgId();
  const viewerId = ctx.appUser?.id ?? null;
  const all = await listInbox(org, access.read, new Date());

  const status = (["open", "snoozed", "closed", "all"] as const).find((s) => s === sp.status) ?? "open";
  const filters: Filters = {
    status,
    channel: sp.channel || null,
    assignee: sp.assignee === "me" || sp.assignee === "unassigned" ? sp.assignee : null,
    unread: sp.unread === "1",
    villaId: sp.villa || null,
  };
  const shown = filterInbox(all.items, filters, viewerId);
  const channels = Object.keys(countByChannel(all.items)).sort();
  const selected = shown.find((i) => i.key === sp.c) ?? all.items.find((i) => i.key === sp.c) ?? null;
  const unread = all.items.filter((i) => i.status === "open" && i.unread).length;
  const waiting = all.items.filter((i) => i.status === "open" && i.slaAgeMs !== null).length;
  const on = (await safeQuery("inbox.tools", getWorkTools(org), NO_TOOLS)).guestInbox;
  const canSetUp = hasPermission(ctx, "channels.write");
  const { c: _open, ...kept } = sp;

  return (
    <div className="work inbox" data-open={selected ? "" : undefined}>
      <WorkHead
        crumb={{ href: "/dashboard", label: "Home" }}
        title="Inbox"
        lead={
          all.items.length === 0
            ? "Letters of guests and owners from every place, together."
            : [waiting ? `${waiting} ${waiting === 1 ? "waits" : "wait"} for an answer` : "Everybody has an answer", unread ? `${unread} not read` : null].filter(Boolean).join(", ") + "."
        }
        actions={
          <>
            {on && canSetUp && (
              <Link href="/dashboard/inbox/automatic" className="btn btn-ghost">
                Answers by themselves
              </Link>
            )}
            {canSetUp && <ToolSwitch tool="guestInbox" on={!on} label={on ? "Use the simple inbox" : "Turn on drafts and translation"} />}
          </>
        }
      />
      <InboxAutoRefresh />

      {all.items.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No letters yet"
          actions={
            <Link href="/dashboard/settings/integrations" className="btn btn-primary">
              Connect WhatsApp or email
            </Link>
          }
        >
          They appear here when a guest or an owner writes to a connected number, in the guest page or in the owner&apos;s cabinet.
        </WorkEmpty>
      ) : (
        <>
          {selected && (
            <Link href={href(sp, { c: undefined })} className="btn btn-ghost talk-back">
              All letters
            </Link>
          )}
          <div className="chat-desk">
            <section className="work-card chat-list" aria-label="Letters">
              <nav className="chat-who" aria-label="Which letters">
                {SHOW.map((t) => (
                  <Link key={t.key} href={href(sp, { status: t.key === "open" ? undefined : t.key, c: undefined })} aria-current={status === t.key ? "page" : undefined}>
                    {t.label}
                  </Link>
                ))}
              </nav>
              <InboxFilters
                now={Object.fromEntries(Object.entries(kept).filter((e): e is [string, string] => Boolean(e[1])))}
                channels={channels.map((c) => ({ value: c, label: CHANNEL_LABEL[c] ?? c }))}
                villas={all.villas.map((v) => ({ value: v.id, label: v.name }))}
              />
              {shown.length === 0 ? (
                <p className="case-none">No letters like this.</p>
              ) : (
                <ul>
                  {shown.map((i) => {
                    const s = talkState(i);
                    return (
                      <li key={i.key}>
                        <Link href={href(sp, { c: i.key })} aria-current={selected?.key === i.key ? "true" : undefined} data-new={i.unread || undefined} scroll={false}>
                          {OURS.has(i.channel) ? (
                            <span className="face">{initials(i.personName ?? i.title)}</span>
                          ) : (
                            <span className="app">
                              <ChannelMark channel={i.channel} name={CHANNEL_LABEL[i.channel] ?? i.channel} />
                            </span>
                          )}
                          <span className="who">
                            <b>{i.personName ?? i.title}</b>
                            <span className="last">
                              {i.lastMessageFrom === "staff" ? "We: " : i.lastMessageFrom === "ai" ? "Assistant: " : ""}
                              {i.lastMessagePreview ?? "Nothing written yet"}
                            </span>
                            <StateDot tone={s.tone}>{s.label}</StateDot>
                          </span>
                          <small>{short(i.lastMessageAt)}</small>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            {selected ? (
              <ConversationPane key={selected.key} kind={selected.kind} id={selected.id} staff={all.staff} viewerId={viewerId} />
            ) : (
              <div className="talk-none">
                <WorkCard title={waiting ? "Choose who to answer" : "Choose a letter"}>
                  <p className="case-text">{waiting ? "Those who have waited longest have a red mark." : "Nobody waits for you now."}</p>
                </WorkCard>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
