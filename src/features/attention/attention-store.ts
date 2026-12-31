import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { attentionItemStates } from "@/lib/db/schema/attention";
import { collectAttentionItems } from "./attention-signals";
import {
  applyStates,
  countByKind,
  rankItems,
  type AttentionItem,
  type ItemState,
} from "./attention-pure";

/** Snooze/dismiss rows for ONE user in ONE org. */
export async function listItemStates(organizationId: string, userId: string): Promise<ItemState[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(attentionItemStates)
    .where(and(eq(attentionItemStates.organizationId, organizationId), eq(attentionItemStates.userId, userId)));
  return rows.map((r) => ({
    itemKey: r.itemKey,
    fingerprint: r.fingerprint,
    action: r.action as "snoozed" | "dismissed",
    snoozedUntil: r.snoozedUntil,
  }));
}

export interface AttentionInbox {
  visible: (AttentionItem & { score: number })[];
  hiddenCount: number;
  counts: ReturnType<typeof countByKind>;
  failedSources: string[];
}

/** What the reader's role may see. Nothing extra unless the page says so. */
export interface AttentionSight {
  /** Online payments that need a person (`direct_booking.deposit.read`). */
  payments?: boolean;
  /** Guests who ask to book on the company's own site (`direct_booking.approve`). */
  requests?: boolean;
  /** Amounts at stake (`finance.read`). */
  money?: boolean;
  /** Amounts guests still owe: whoever takes bookings collects them. */
  balances?: boolean;
}

/** Ranked first, on the true amounts; then the amounts this reader may not see are not sent. */
const veil = <T extends AttentionItem>(items: T[], sight: AttentionSight): T[] =>
  items.map((i) =>
    sight.money || (sight.balances && i.kind === "booking_unpaid") || i.kind === "payment_needs_person" || i.kind === "booking_request" ? i : { ...i, moneyMinor: null, currency: null },
  );

const allowed = (items: AttentionItem[], sight: AttentionSight) =>
  items.filter((i) => (sight.payments || i.kind !== "payment_needs_person") && (sight.requests || i.kind !== "booking_request"));

export async function loadAttentionInbox(
  organizationId: string,
  userId: string | null,
  sight: AttentionSight = {},
  now = new Date(),
): Promise<AttentionInbox> {
  const [{ items, failedSources }, states] = await Promise.all([
    collectAttentionItems(organizationId),
    userId ? listItemStates(organizationId, userId) : Promise.resolve([] as ItemState[]),
  ]);
  const { visible, hidden } = applyStates(allowed(items, sight), states, now);
  return {
    visible: veil(rankItems(visible), sight),
    hiddenCount: hidden.length,
    counts: countByKind(visible),
    failedSources,
  };
}

/** Hidden (snoozed / dismissed, state unchanged) items, for the "Show hidden" view. */
export async function loadHiddenItems(organizationId: string, userId: string, sight: AttentionSight = {}, now = new Date()) {
  const [{ items }, states] = await Promise.all([
    collectAttentionItems(organizationId),
    listItemStates(organizationId, userId),
  ]);
  const { hidden } = applyStates(allowed(items, sight), states, now);
  const byKey = new Map(states.map((s) => [s.itemKey, s]));
  return veil(rankItems(hidden), sight).map((i) => ({ ...i, state: byKey.get(i.key)! }));
}

export async function upsertItemState(args: {
  organizationId: string;
  userId: string;
  item: AttentionItem;
  action: "snoozed" | "dismissed";
  snoozedUntil: Date | null;
}) {
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  const { organizationId, userId, item, action, snoozedUntil } = args;
  await db
    .insert(attentionItemStates)
    .values({
      organizationId,
      userId,
      itemKey: item.key,
      kind: item.kind,
      entityId: item.entityId,
      fingerprint: item.fingerprint,
      action,
      snoozedUntil,
    })
    .onConflictDoUpdate({
      target: [attentionItemStates.organizationId, attentionItemStates.userId, attentionItemStates.itemKey],
      set: { fingerprint: item.fingerprint, action, snoozedUntil, updatedAt: sql`now()` },
    });
}

export async function deleteItemState(organizationId: string, userId: string, itemKeyValue: string) {
  const db = getDb();
  if (!db) throw new Error("Database unavailable");
  await db
    .delete(attentionItemStates)
    .where(
      and(
        eq(attentionItemStates.organizationId, organizationId),
        eq(attentionItemStates.userId, userId),
        eq(attentionItemStates.itemKey, itemKeyValue),
      ),
    );
}

