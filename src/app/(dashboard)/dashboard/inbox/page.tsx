import { humanize } from "@/lib/display";
import Link from "next/link";
import { Card, HandoffBadge } from "@/components/dashboard/primitives";
import { Forbidden } from "@/components/ui/state";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { inboxAccess } from "@/features/inbox/inbox-access";
import { listInbox } from "@/features/inbox/inbox-queries";
import { CHANNEL_LABEL } from "@/features/inbox/inbox-reply";
import {
  countByChannel,
  filterInbox,
  formatAge,
  slaTone,
  type InboxFilters,
  type InboxItem,
  type InboxStatus,
} from "@/features/inbox/inbox-pure";
import { APP_TIME_ZONE } from "@/lib/timezone";
import { ToolSwitch } from "@/components/calendar/tool-switch";
import { hasPermission } from "@/features/auth/permissions";
import { getWorkTools, NO_TOOLS } from "@/features/workspace/tools";
import { safeQuery } from "@/lib/development/safe-query";
import { InboxAutoRefresh, ConversationPane } from "./_inbox-client";

export const metadata = { title: "Inbox" };
export const dynamic = "force-dynamic";

type SP = { channel?: string; assignee?: string; unread?: string; villa?: string; status?: string; c?: string };

const STATUS_TABS: { key: InboxStatus | "all"; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "snoozed", label: "Snoozed" },
  { key: "closed", label: "Closed" },
  { key: "all", label: "All" },
];
const SLA_TONE = { ok: "ok", warn: "warn", danger: "danger", none: "soft" } as const;

function href(sp: SP, patch: Partial<SP>): string {
  const merged: Record<string, string | undefined> = { ...sp, ...patch };
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `/dashboard/inbox?${s}` : "/dashboard/inbox";
}

function fmtTime(d: Date | null): string {
  if (!d) return "";
  return d.toLocaleString("en-GB", { timeZone: APP_TIME_ZONE, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await getCurrentUserContext();
  const access = await inboxAccess();
  if (!access.isInternal) {
    return <Forbidden title="Internal access only" reason="The inbox is for the team." homeHref="/dashboard" homeLabel="Back to dashboard" />;
  }
  const sp = await searchParams;
  const org = await requireOrgId();
  const viewerId = ctx.appUser?.id ?? null;
  const now = new Date();
  const all = await listInbox(org, access.read, now);

  const status = (["open", "snoozed", "closed", "all"] as const).find((s) => s === sp.status) ?? "open";
  const filters: InboxFilters = {
    status,
    channel: sp.channel || null,
    assignee: sp.assignee === "me" || sp.assignee === "unassigned" ? sp.assignee : null,
    unread: sp.unread === "1",
    villaId: sp.villa || null,
  };
  // Channel chips count within the other filters, so the numbers match what a click will show.
  const withoutChannel = filterInbox(all.items, { ...filters, channel: null }, viewerId);
  const shown = filterInbox(all.items, filters, viewerId);
  const byChannel = countByChannel(withoutChannel);
  const selected = shown.find((i) => i.key === sp.c) ?? all.items.find((i) => i.key === sp.c) ?? null;
  const unreadTotal = all.items.filter((i) => i.status === "open" && i.unread).length;
  const on = (await safeQuery("inbox.tools", getWorkTools(org), NO_TOOLS)).guestInbox;
  const canSetUp = hasPermission(ctx, "channels.write");
  const tap = on ? "max-lg:min-h-11 inline-flex items-center" : "";
  // On a phone an open conversation takes the whole screen.
  const behind = on && selected ? "max-lg:hidden" : "";

  const chip = (label: string, to: string, active: boolean, n?: number) => (
    <Link
      key={label}
      href={to}
      className={`rounded-full border px-3 py-1 text-xs ${tap} ${active ? "border-accent bg-accent text-white" : "border-line-soft text-ink-2"}`}
    >
      {label}
      {n !== undefined && <> <span className="num ml-1">{n}</span></>}
    </Link>
  );

  const row = (i: InboxItem) => {
    const active = selected?.key === i.key;
    const tone = slaTone(i.slaAgeMs);
    return (
      <li key={i.key} className={`border-b border-line-soft ${active ? "bg-canvas" : ""}`}>
        <Link href={href(sp, { c: i.key })} className="block px-4 py-3 no-underline">
          <div className="flex items-center gap-2">
            {i.unread && <span aria-label="Unread" className="inline-block h-2 w-2 rounded-full bg-danger" />}
            <span className={`row-title truncate ${i.unread ? "font-semibold" : ""}`}>{i.personName ?? i.title}</span>
            <span className="ml-auto text-[11px] text-ink-3 num whitespace-nowrap">{fmtTime(i.lastMessageAt)}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <HandoffBadge tone="info">{CHANNEL_LABEL[i.channel] ?? i.channel}</HandoffBadge>
            {i.bookingCode && <HandoffBadge tone="soft">{i.bookingCode}</HandoffBadge>}
            {i.villaName && <span className="text-[11px] text-ink-3">{i.villaName}</span>}
            {i.status !== "open" && <HandoffBadge tone="gold">{humanize(i.status)}</HandoffBadge>}
            {i.needsHuman && <HandoffBadge tone="warn">human requested</HandoffBadge>}
            {i.slaAgeMs !== null && <HandoffBadge tone={SLA_TONE[tone]}>waiting {formatAge(i.slaAgeMs)}</HandoffBadge>}
          </div>
          {i.title !== i.personName && i.personName && <div className="mt-0.5 text-xs text-ink-2 truncate">{i.title}</div>}
          <div className="mt-0.5 text-xs text-ink-3 truncate">
            {i.lastMessageFrom === "staff" || i.lastMessageFrom === "ai" ? "You: " : ""}
            {i.lastMessagePreview ?? "No messages"}
          </div>
          <div className="mt-0.5 text-[11px] text-ink-3">{i.assignedToName ? `Assigned to ${i.assignedToName}` : "Unassigned"}</div>
        </Link>
      </li>
    );
  };

  return (
    <>
      <div className="page-header">
        <div className="left">
          <div className="crumb">
            <Link href="/dashboard">Overview</Link> / <span>Inbox</span>
          </div>
          <h1>Inbox</h1>
          <p className="text-[13px] text-ink-3 mt-2 max-w-[720px]">
            Guest and owner conversations from every channel in one place: connected messaging channels, the guest-app concierge chat,
            direct-booking messages and the owner portal. Replies go out through each channel&apos;s own sender; channels that are not
            connected are shown read-only. {unreadTotal} unread.
          </p>
          {(canSetUp || on) && (
            <p className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
              {!on && <span>Platform messages, AI drafts, saved replies and translation, for your whole team.</span>}
              {on && canSetUp && <Link href="/dashboard/inbox/automatic" className={`underline ${tap}`}>Automatic answers</Link>}
              {canSetUp && <ToolSwitch tool="guestInbox" on={!on} label={on ? "Use the previous inbox" : "Try the guest inbox"} />}
            </p>
          )}
        </div>
      </div>
      <InboxAutoRefresh />
      {behind && <div className="lg:hidden mb-3"><Link href={href(sp, { c: undefined })} className="btn btn-secondary btn-sm min-h-11">All conversations</Link></div>}

      <div className={`flex flex-wrap gap-2 ${behind}`}>
        {STATUS_TABS.map((t) => chip(t.label, href(sp, { status: t.key === "open" ? undefined : t.key, c: undefined }), status === t.key))}
        <span className="mx-1 text-ink-3">|</span>
        {chip("Assigned to me", href(sp, { assignee: sp.assignee === "me" ? undefined : "me" }), filters.assignee === "me")}
        {chip("Unassigned", href(sp, { assignee: sp.assignee === "unassigned" ? undefined : "unassigned" }), filters.assignee === "unassigned")}
        {chip("Unread", href(sp, { unread: sp.unread === "1" ? undefined : "1" }), Boolean(filters.unread))}
      </div>
      <div className={`flex flex-wrap gap-2 items-center ${behind}`}>
        {chip("All channels", href(sp, { channel: undefined }), !filters.channel, withoutChannel.length)}
        {Object.entries(byChannel).sort().map(([ch, n]) => chip(CHANNEL_LABEL[ch] ?? ch, href(sp, { channel: filters.channel === ch ? undefined : ch }), filters.channel === ch, n))}
        {all.villas.length > 0 && (
          <form method="get" action="/dashboard/inbox" className="ml-auto flex items-center gap-2">
            {Object.entries(sp).filter(([k, v]) => v && k !== "villa" && k !== "c").map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <label className="text-xs text-ink-3" htmlFor="villa-filter">Villa</label>
            <select id="villa-filter" name="villa" defaultValue={sp.villa ?? ""} className={`h-8 rounded-sm border border-line-soft bg-canvas px-2 text-xs ${tap}`}>
              <option value="">All villas</option>
              {all.villas.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <button type="submit" className={`h-8 rounded-sm border border-line-soft px-3 text-xs ${tap}`}>Filter</button>
          </form>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_1fr] items-start">
        <Card padding="none" overflowHidden className={behind}>
          {shown.length === 0 ? (
            <p className="empty-note px-5">
              {all.items.length === 0
                ? "No conversations yet. They appear here once guests or owners write in through a connected channel, the guest app or the owner portal."
                : "No conversations match these filters."}
            </p>
          ) : (
            <ul className="m-0 p-0 list-none max-h-[70vh] overflow-y-auto">{shown.map(row)}</ul>
          )}
        </Card>
        <div className="min-w-0">
          {selected ? (
            <ConversationPane
              key={selected.key}
              kind={selected.kind}
              id={selected.id}
              staff={all.staff}
              viewerId={viewerId}
            />
          ) : (
            <Card padding="default">
              <p className="empty-note">Select a conversation to read the full timeline and reply.</p>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
