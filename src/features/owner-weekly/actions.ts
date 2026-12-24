"use server";

import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { ownerNotificationPrefs } from "@/lib/db/schema/owner-notification-prefs";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { retryWeekly, weeklyRecipients } from "./send";

const PAGE = "/dashboard/owners/weekly";
const OFF = { ok: false, error: "Weekly summaries are not switched on for your company." };
type Result = { ok: boolean; error?: string };

export async function setOwnerWeeklyAction(input: { ownerId: string; on: boolean }): Promise<Result> {
  const ctx = await requirePermission("owners.write");
  const parsed = z.object({ ownerId: z.string().uuid(), on: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Unknown owner." };
  const organizationId = await requireOrgId();
  const { ownerId, on } = parsed.data;
  if (!(await weeklyRecipients(organizationId)).some((o) => o.id === ownerId)) return { ok: false, error: "Unknown owner." };
  await requireDb()
    .insert(ownerNotificationPrefs)
    .values({ organizationId, ownerId, weeklySummary: on })
    .onConflictDoUpdate({ target: ownerNotificationPrefs.ownerId, set: { weeklySummary: on, updatedAt: sql`now()` } });
  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "owner.weekly_summary.set", entityType: "owner", entityId: ownerId, after: { on } });
  revalidatePath(PAGE);
  return { ok: true };
}

export async function retryOwnerWeeklyAction(input: { summaryId: string; channel: "email" | "whatsapp" }): Promise<Result> {
  const ctx = await requirePermission("owners.write");
  const parsed = z.object({ summaryId: z.string().uuid(), channel: z.enum(["email", "whatsapp"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Unknown summary." };
  const organizationId = await requireOrgId();
  if (!(await getWorkTools(organizationId)).ownerWeekly) return OFF;
  const res = await retryWeekly(organizationId, parsed.data.summaryId, parsed.data.channel);
  if (!res.ok) return res;
  await recordAuditEvent({ organizationId, actorUserId: ctx.appUser?.id ?? null, action: "owner.weekly_summary.retry", entityType: "owner_weekly_summary", entityId: parsed.data.summaryId, after: { channel: parsed.data.channel, outcome: res.outcome } });
  revalidatePath(PAGE);
  return { ok: true };
}
