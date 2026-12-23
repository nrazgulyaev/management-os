"use server";

import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { ownerNotificationPrefs } from "@/lib/db/schema/owner-notification-prefs";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentOwnerContext, getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { requireOwnerWrite } from "@/features/owner-portal/require-owner-write";
import { getWorkTools } from "@/features/workspace/tools";
import { LANGUAGES, languageOf, type Language } from "@/features/owner-weekly/weekly-pure";

/** The signed-in owner's weekly summary settings; null when their company does not send one. */
export async function getOwnerWeeklyPrefs(): Promise<{ on: boolean; language: Language } | null> {
  const owner = await getCurrentOwnerContext();
  if (!owner) return null;
  const organizationId = await getOwnerOrgId(owner.ownerId);
  if (!organizationId || !(await getWorkTools(organizationId)).ownerWeekly) return null;
  const [row] = await requireDb()
    .select({ on: ownerNotificationPrefs.weeklySummary, language: ownerNotificationPrefs.language })
    .from(ownerNotificationPrefs)
    .where(eq(ownerNotificationPrefs.ownerId, owner.ownerId))
    .limit(1);
  return { on: row?.on ?? true, language: languageOf(row?.language) };
}

export async function updateOwnerWeeklyPrefsAction(input: { on: boolean; language: string }): Promise<{ ok: boolean; error?: string }> {
  const auth = await requireOwnerWrite();
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = z.object({ on: z.boolean(), language: z.enum(LANGUAGES) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Choose a language from the list." };
  const organizationId = await getOwnerOrgId(auth.ownerId);
  if (!organizationId) return { ok: false, error: "Could not resolve your organisation." };
  const values = { weeklySummary: parsed.data.on, language: parsed.data.language };
  await requireDb()
    .insert(ownerNotificationPrefs)
    .values({ organizationId, ownerId: auth.ownerId, ...values })
    .onConflictDoUpdate({ target: ownerNotificationPrefs.ownerId, set: { ...values, updatedAt: sql`now()` } });
  await recordAuditEvent({ organizationId, actorUserId: auth.appUserId, action: "owner.weekly_summary.prefs", entityType: "owner", entityId: auth.ownerId, after: parsed.data });
  revalidatePath("/owner/preferences");
  return { ok: true };
}
