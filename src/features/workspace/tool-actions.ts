"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgWorkTools } from "@/lib/db/schema/live-calendar";
import { guestJourneyRules } from "@/lib/db/schema/guest-journey";
import { recordAuditEvent } from "@/features/audit/services";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { stopUnsent } from "@/features/guest-journey/runner";

const schema = z.object({ tool: z.enum(["liveCalendar", "managerDesk", "guestInbox", "automations", "ownerWeekly", "onlinePayments", "bookingSite", "payoutMatching", "stayTax"]), on: z.boolean() });

/** Switch a new screen on or off for the whole company. */
export async function setWorkToolAction(input: z.infer<typeof schema>): Promise<{ ok: boolean; error?: string }> {
  const ctx = await requirePermission("channels.write");
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Unknown screen." };
  if (parsed.data.tool === "stayTax" && parsed.data.on) return { ok: false, error: "Switch this on from Finance, Taxes, Stay taxes, after your adviser confirmed the rules." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const { tool, on } = parsed.data;
  const by = ctx.appUser?.id ?? null;
  await db
    .insert(orgWorkTools)
    .values({ organizationId, [tool]: on, updatedBy: by })
    .onConflictDoUpdate({ target: orgWorkTools.organizationId, set: { [tool]: on, updatedBy: by, updatedAt: new Date() } });
  if (tool === "automations" && !on) {
    // Rules come back only through their preview, not by themselves when the screen is switched on again.
    await db
      .update(guestJourneyRules)
      .set({ status: "paused", updatedAt: new Date() })
      .where(and(eq(guestJourneyRules.organizationId, organizationId), ne(guestJourneyRules.actionType, "suggestion"), eq(guestJourneyRules.status, "active")));
    await stopUnsent(organizationId, {}, "Automations were switched off.");
  }
  await recordAuditEvent({
    organizationId,
    actorUserId: by,
    action: "workspace.tool.set",
    entityType: "organization",
    entityId: organizationId,
    after: { [tool]: on },
  });
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}
