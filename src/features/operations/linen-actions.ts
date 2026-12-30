"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getDb, rowsOf } from "@/lib/db/client";
import { tellAboutLinen } from "./linen";
import { LINEN_KINDS, linenMissing, linenTotal, linenWords, type LinenCount, type LinenKind } from "./linen-pure";

export type LinenResult = { ok: true } | { ok: false; error: string };

const kinds = z.enum(LINEN_KINDS as [LinenKind, ...LinenKind[]]);
const refresh = () => ["/field/linen", "/dashboard/operations/linen", "/dashboard/operations/housekeeping"].forEach((p) => revalidatePath(p));

/** Any cleaner adds to the pile. A minus takes a wrong count back. */
export async function addDirtyLinenAction(input: LinenCount): Promise<LinenResult> {
  await requirePermission("housekeeping.write");
  const parsed = z.record(kinds, z.number().int().min(-500).max(500)).safeParse(input);
  const db = getDb();
  if (!parsed.success || !db) return { ok: false, error: "Check the numbers." };
  const items = Object.entries(parsed.data).filter(([, n]) => n) as Array<[LinenKind, number]>;
  if (items.length === 0) return { ok: false, error: "Count something first." };
  const organizationId = await requireOrgId();
  await db.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO linen_loads (organization_id) VALUES (${organizationId}::uuid) ON CONFLICT (organization_id) WHERE status = 'collecting' DO NOTHING`);
    const [load] = rowsOf<{ id: string }>(await tx.execute(sql`SELECT id::text FROM linen_loads WHERE organization_id = ${organizationId}::uuid AND status = 'collecting' FOR UPDATE`));
    if (!load) throw new Error("the pile was just sent");
    for (const [kind, n] of items) {
      await tx.execute(sql`
        INSERT INTO linen_load_items (load_id, kind, quantity) VALUES (${load.id}::uuid, ${kind}, ${Math.max(0, n)})
        ON CONFLICT (load_id, kind) DO UPDATE SET quantity = least(5000, greatest(0, linen_load_items.quantity + ${n}))`);
    }
  });
  refresh();
  return { ok: true };
}

/** The pile goes to the laundry. */
export async function sendLinenAction(input: { laundry?: string }): Promise<LinenResult> {
  await requirePermission("operations.assign");
  const laundry = z.string().trim().max(80).catch("").parse(input.laundry ?? "");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const [organizationId, me] = [await requireOrgId(), await getCurrentAppUser()];
  const [load] = rowsOf<{ id: string }>(
    await db.execute(sql`
      UPDATE linen_loads l SET status = 'sent', sent_at = now(), sent_by = ${me?.id ?? null}::uuid, laundry = ${laundry || null}
       WHERE l.organization_id = ${organizationId}::uuid AND l.status = 'collecting' AND EXISTS (SELECT 1 FROM linen_load_items i WHERE i.load_id = l.id AND i.quantity > 0)
      RETURNING l.id::text`),
  );
  if (!load) return { ok: false, error: "There is no dirty linen to send." };
  await recordAuditEvent({ organizationId, actorUserId: me?.id ?? null, action: "operations.linen.sent", entityType: "linen_load", entityId: load.id, after: { laundry: laundry || null } });
  refresh();
  return { ok: true };
}

const backSchema = z.object({ loadId: z.string().uuid(), back: z.record(kinds, z.number().int().min(0).max(5000)) });

/** A load came back, counted. What is missing goes to the managers. */
export async function linenBackAction(input: z.input<typeof backSchema>): Promise<LinenResult> {
  await requirePermission("operations.assign");
  const parsed = backSchema.safeParse(input);
  const db = getDb();
  if (!parsed.success || !db) return { ok: false, error: "Check the numbers." };
  const back = parsed.data.back as LinenCount;
  const [organizationId, me] = [await requireOrgId(), await getCurrentAppUser()];
  const done = await db.transaction(async (tx) => {
    const [load] = rowsOf<{ id: string; laundry: string | null }>(
      await tx.execute(sql`
        UPDATE linen_loads SET status = 'back', back_at = now(), back_by = ${me?.id ?? null}::uuid
         WHERE id = ${parsed.data.loadId}::uuid AND organization_id = ${organizationId}::uuid AND status = 'sent' RETURNING id::text, laundry`),
    );
    if (!load) return null;
    const items = rowsOf<{ kind: LinenKind; quantity: number }>(await tx.execute(sql`SELECT kind, quantity FROM linen_load_items WHERE load_id = ${load.id}::uuid`));
    for (const i of items) await tx.execute(sql`UPDATE linen_load_items SET back_quantity = ${back[i.kind] ?? 0} WHERE load_id = ${load.id}::uuid AND kind = ${i.kind}`);
    return { load, sent: Object.fromEntries(items.map((i) => [i.kind, i.quantity])) as LinenCount };
  });
  if (!done) return { ok: false, error: "This load is already back." };
  const missing = linenMissing(done.sent, back);
  await recordAuditEvent({ organizationId, actorUserId: me?.id ?? null, action: "operations.linen.back", entityType: "linen_load", entityId: done.load.id, after: { missing } });
  if (linenTotal(missing) > 0) await tellAboutLinen(organizationId, `missing:${done.load.id}`, `${linenTotal(missing)} ${linenTotal(missing) === 1 ? "piece" : "pieces"} missing from ${done.load.laundry || "the laundry"}`, `${linenWords(missing)}. Counted by ${me?.fullName ?? "staff"}.`);
  refresh();
  return { ok: true };
}
