import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyState, countByChannel, effectiveStatus, filterInbox, formatAge, isAwaitingReply, isUnread,
  mergeTimeline, slaAgeMs, slaTone, snoozeUntil, sortInbox,
  type InboxState, type RawConversation,
} from "../src/features/inbox/inbox-pure";

const now = new Date("2026-12-21T10:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);

function raw(over: Partial<RawConversation> & { id: string }): RawConversation {
  return {
    kind: "thread", channel: "whatsapp", title: "T", personName: "P", bookingId: null, bookingCode: null,
    villaId: null, villaName: null, lastMessageAt: ago(5), lastMessagePreview: "hi", lastMessageFrom: "guest",
    lastInboundAt: ago(5), lastOutboundAt: null, nativeUnread: true, ...over,
  };
}
const st = (o: Partial<InboxState>): InboxState => ({
  status: "open", snoozedUntil: null, assignedToUserId: null, lastReadAt: null, statusChangedAt: null, ...o,
});

test("awaiting reply + SLA age", () => {
  assert.equal(isAwaitingReply({ lastInboundAt: ago(30), lastOutboundAt: null }), true);
  assert.equal(isAwaitingReply({ lastInboundAt: ago(30), lastOutboundAt: ago(10) }), false);
  assert.equal(isAwaitingReply({ lastInboundAt: ago(30), lastOutboundAt: ago(10), needsHuman: true }), true);
  assert.equal(isAwaitingReply({ lastInboundAt: null, lastOutboundAt: ago(10) }), false);
  assert.equal(slaAgeMs({ lastInboundAt: ago(90), lastOutboundAt: null }, now), 90 * 60_000);
  assert.equal(slaAgeMs({ lastInboundAt: ago(90), lastOutboundAt: ago(1) }, now), null);
});

test("SLA tone + age formatting", () => {
  assert.equal(slaTone(null), "none");
  assert.equal(slaTone(30 * 60_000), "ok");
  assert.equal(slaTone(2 * 3_600_000), "warn");
  assert.equal(slaTone(5 * 3_600_000), "danger");
  assert.equal(formatAge(20_000), "<1m");
  assert.equal(formatAge(45 * 60_000), "45m");
  assert.equal(formatAge(5 * 3_600_000), "5h");
  assert.equal(formatAge(72 * 3_600_000), "3d");
});

test("effective status: closed/snoozed reopen on new inbound or expired snooze", () => {
  const closed = st({ status: "closed", statusChangedAt: ago(60) });
  assert.equal(effectiveStatus(closed, ago(120), now), "closed");
  assert.equal(effectiveStatus(closed, ago(10), now), "open");
  const snz = st({ status: "snoozed", statusChangedAt: ago(60), snoozedUntil: new Date(now.getTime() + 3_600_000) });
  assert.equal(effectiveStatus(snz, ago(120), now), "snoozed");
  assert.equal(effectiveStatus({ ...snz, snoozedUntil: ago(1) }, ago(120), now), "open");
  assert.equal(effectiveStatus(snz, ago(5), now), "open");
  assert.equal(effectiveStatus(null, null, now), "open");
});

test("unread: read marker wins, native fallback before first open", () => {
  assert.equal(isUnread({ lastInboundAt: ago(5), lastReadAt: ago(1), nativeUnread: true }), false);
  assert.equal(isUnread({ lastInboundAt: ago(5), lastReadAt: ago(10), nativeUnread: false }), true);
  assert.equal(isUnread({ lastInboundAt: ago(5), lastReadAt: null, nativeUnread: false }), false);
  assert.equal(isUnread({ lastInboundAt: ago(5), lastReadAt: null, nativeUnread: null }), true);
  assert.equal(isUnread({ lastInboundAt: null, lastReadAt: null, nativeUnread: true }), false);
});

test("sort: awaiting first (oldest inbound first), then recency", () => {
  const a = applyState(raw({ id: "a", lastInboundAt: ago(10), lastMessageAt: ago(10) }), null, null, now); // waiting 10m
  const b = applyState(raw({ id: "b", lastInboundAt: ago(200), lastMessageAt: ago(200) }), null, null, now); // waiting 200m
  const c = applyState(raw({ id: "c", lastInboundAt: ago(500), lastOutboundAt: ago(1), lastMessageAt: ago(1) }), null, null, now);
  const d = applyState(raw({ id: "d", lastInboundAt: ago(500), lastOutboundAt: ago(50), lastMessageAt: ago(50) }), null, null, now);
  assert.deepEqual(sortInbox([c, a, d, b]).map((i) => i.id), ["b", "a", "c", "d"]);
});

test("filters: channel / assignee / unread / villa / status", () => {
  const items = [
    applyState(raw({ id: "1", channel: "whatsapp", villaId: "v1" }), st({ assignedToUserId: "u1", lastReadAt: ago(1) }), "U1", now),
    applyState(raw({ id: "2", channel: "email", villaId: "v2" }), null, null, now),
    applyState(raw({ id: "3", kind: "owner", channel: "owner" }), st({ status: "closed", statusChangedAt: ago(1), assignedToUserId: "u2" }), "U2", now),
  ];
  const ids = (f: Parameters<typeof filterInbox>[1], me: string | null = "u1") => filterInbox(items, f, me).map((i) => i.id);
  assert.deepEqual(ids({}), ["1", "2"]); // default open
  assert.deepEqual(ids({ status: "all" }), ["1", "2", "3"]);
  assert.deepEqual(ids({ status: "closed" }), ["3"]);
  assert.deepEqual(ids({ channel: "email" }), ["2"]);
  assert.deepEqual(ids({ assignee: "me" }), ["1"]);
  assert.deepEqual(ids({ assignee: "me" }, null), []);
  assert.deepEqual(ids({ assignee: "unassigned" }), ["2"]);
  assert.deepEqual(ids({ unread: true }), ["2"]);
  assert.deepEqual(ids({ villaId: "v1" }), ["1"]);
  assert.deepEqual(countByChannel(items), { whatsapp: 1, email: 1, owner: 1 });
});

test("timeline merge: chronological, stable, notes interleaved", () => {
  const t = (id: string, min: number, from: "guest" | "staff" | "note") => ({ id, at: ago(min), from, authorName: null, text: id });
  const merged = mergeTimeline([t("m1", 30, "guest"), t("m2", 10, "staff")], [t("n1", 20, "note")]);
  assert.deepEqual(merged.map((e) => e.id), ["m1", "n1", "m2"]);
});

test("snooze presets", () => {
  assert.equal(snoozeUntil("1h", now).getTime(), now.getTime() + 3_600_000);
  assert.equal(snoozeUntil("3d", now).getTime(), now.getTime() + 3 * 86_400_000);
  // 10:00Z = 18:00 WITA on 21 Dec -> tomorrow 08:00 WITA = 22 Dec 00:00Z
  assert.equal(snoozeUntil("tomorrow", now).toISOString(), "2026-12-22T00:00:00.000Z");
  // 17:00Z = 01:00 WITA on 22 Dec -> tomorrow is 23 Dec 08:00 WITA = 23 Dec 00:00Z
  assert.equal(snoozeUntil("tomorrow", new Date("2026-12-21T17:00:00Z")).toISOString(), "2026-12-23T00:00:00.000Z");
});
