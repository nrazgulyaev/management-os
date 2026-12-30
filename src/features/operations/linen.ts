import "server-only";

import { sql } from "drizzle-orm";
import { queueNotification } from "@/features/notifications/services";
import { getDb, rowsOf } from "@/lib/db/client";
import { linenTotal, linenWords, type LinenCount, type LinenKind } from "./linen-pure";

/** Linen to send, at the laundry and back. */

export interface LinenLoad {
  id: string;
  laundry: string | null;
  sentAt: Date | null;
  sentBy: string | null;
  backAt: Date | null;
  items: LinenCount;
  back: LinenCount;
}
export interface LinenDesk {
  /** The pile of dirty linen waiting to be sent. */
  dirty: LinenCount;
  away: LinenLoad[];
  /** The last loads that came back. */
  returned: LinenLoad[];
  /** The laundry used last, offered next time. */
  laundry: string | null;
}

/** Longer than this at the laundry, the managers are told. */
export const LAUNDRY_DAYS = 3;

export async function loadLinen(organizationId: string): Promise<LinenDesk> {
  const db = getDb();
  if (!db) return { dirty: {}, away: [], returned: [], laundry: null };
  type R = { id: string; status: string; laundry: string | null; sent_at: string | null; sent_by: string | null; back_at: string | null; items: Array<{ kind: LinenKind; n: number; back: number | null }> };
  const rows = rowsOf<R>(
    await db.execute(sql`
      SELECT l.id::text, l.status, l.laundry, l.sent_at, u.full_name AS sent_by, l.back_at,
             coalesce((SELECT json_agg(json_build_object('kind', i.kind, 'n', i.quantity, 'back', i.back_quantity)) FROM linen_load_items i WHERE i.load_id = l.id), '[]'::json) AS items
        FROM linen_loads l LEFT JOIN app_users u ON u.id = l.sent_by
       WHERE l.organization_id = ${organizationId}::uuid AND (l.status <> 'back' OR l.back_at > now() - interval '60 days')
       ORDER BY l.sent_at DESC NULLS FIRST LIMIT 60`),
  );
  const count = (r: R, of: (i: R["items"][number]) => number | null): LinenCount => Object.fromEntries(r.items.flatMap((i) => (of(i) ? [[i.kind, of(i)!]] : [])));
  const loads = rows.map((r) => ({
    status: r.status,
    id: r.id,
    laundry: r.laundry,
    sentAt: r.sent_at ? new Date(r.sent_at) : null,
    sentBy: r.sent_by,
    backAt: r.back_at ? new Date(r.back_at) : null,
    items: count(r, (i) => i.n),
    back: count(r, (i) => i.back),
  }));
  return {
    dirty: loads.find((l) => l.status === "collecting")?.items ?? {},
    away: loads.filter((l) => l.status === "sent").reverse(),
    returned: loads.filter((l) => l.status === "back").slice(0, 8),
    laundry: loads.find((l) => l.laundry)?.laundry ?? null,
  };
}

export async function tellAboutLinen(organizationId: string, key: string, title: string, body: string): Promise<void> {
  for (const role of ["housekeeping_supervisor", "operations_manager", "property_manager"]) {
    try {
      await queueNotification({
        organizationId,
        channel: "in_app",
        templateKey: "linen",
        title,
        body,
        priority: "normal",
        recipientType: "role",
        payload: { recipientRole: role, href: "/dashboard/operations/linen" },
        dedupeKey: `linen:${key}:${role}`,
      });
    } catch (e) {
      console.warn("[linen] notification failed", e);
    }
  }
}

/** One word to the managers about each load that stays away too long. */
export async function lateLaundry(organizationId: string, now = new Date()): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  const late = (await loadLinen(organizationId)).away.filter((l) => l.sentAt && now.getTime() - l.sentAt.getTime() > LAUNDRY_DAYS * 86_400_000);
  if (late.length === 0) return 0;
  // The queue only stops a second copy while the first is unsent, so sent ones are looked up.
  const told = new Set(
    rowsOf<{ key: string }>(await db.execute(sql`SELECT DISTINCT dedupe_key AS key FROM notification_queue WHERE organization_id = ${organizationId}::uuid AND dedupe_key LIKE 'linen:late:%'`)).map((r) => r.key.split(":")[2]),
  );
  const fresh = late.filter((l) => !told.has(l.id));
  for (const l of fresh) await tellAboutLinen(organizationId, `late:${l.id}`, `Linen is not back from ${l.laundry || "the laundry"}`, `${linenTotal(l.items)} pieces, sent more than ${LAUNDRY_DAYS} days ago: ${linenWords(l.items)}.`);
  return fresh.length;
}
