"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, gte, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { bookings } from "@/lib/db/schema/bookings";
import {
  bookingAutomationRules,
} from "@/lib/db/schema/integrations";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  automationRuleIdSchema,
  bookingIdSchema,
  offsetMinutes,
  taskRuleFormSchema,
  taskTitle,
  type TaskRuleForm,
} from "./schema";
import { checklistTemplates } from "@/lib/db/schema/operations";
import { baliDate } from "@/lib/stay-dates";
import { anchorsInOrg } from "@/lib/tenancy/ownership";
import { automationRuleOwnedByOrg } from "./rule-scope";
import { activeStaff, runBookingAutomationForBooking } from "./services";
import type { ActionResult } from "@/features/projects/actions";

type RuleResult = { ok: true } | { ok: false; error: string };

const refresh = () => {
  for (const path of ["/dashboard/integrations/automation", "/dashboard/integrations", "/dashboard/guest-journey/rules"]) revalidatePath(path);
};

/** Makes a rule, or changes one of the company's own. Tasks that already exist stay as they are. */
export async function saveTaskRuleAction(input: TaskRuleForm): Promise<RuleResult> {
  await requirePermission("automation.write");
  const parsed = taskRuleFormSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const v = parsed.data;
  const projectId = v.place.startsWith("p:") ? v.place.slice(2) : null;
  const villaId = v.place.startsWith("v:") ? v.place.slice(2) : null;

  if (!(await anchorsInOrg(db, { villaId, projectId }, organizationId))) return { ok: false, error: "This villa was not found." };
  if (v.assignedTo && !(await activeStaff(organizationId, v.assignedTo))) return { ok: false, error: "This person was not found." };

  const row = {
    ruleName: v.name,
    // Rules run when a booking comes; this says which end of the stay the time counts from.
    triggerEvent: v.anchor === "check-in" ? "checkin_due" : "checkout_due",
    taskCategory: v.kind,
    checklistTemplateKey: v.checklistKey || null,
    titleTemplate: taskTitle(v.name, v.anchor),
    dueOffsetMinutes: offsetMinutes(v),
    priority: v.priority,
    projectId,
    villaId,
    assignedTo: v.assignedTo || null,
  };
  const newType = v.kind === "housekeeping" ? "turnover_clean" : null;

  // TENANCY: a rule of another company matches no row.
  const mine = v.id ? and(eq(bookingAutomationRules.id, v.id), ne(bookingAutomationRules.status, "archived"), automationRuleOwnedByOrg(organizationId)) : undefined;
  const [old] = mine ? await db.select().from(bookingAutomationRules).where(mine).limit(1) : [];
  if (v.id && !old) return { ok: false, error: "This rule is no longer there. Reload the page." };
  // The one the rule already has may be missing from the catalogue; only a new choice is checked.
  if (v.checklistKey && v.checklistKey !== old?.checklistTemplateKey) {
    const [known] = await db
      .select({ id: checklistTemplates.id })
      .from(checklistTemplates)
      .where(and(eq(checklistTemplates.key, v.checklistKey), eq(checklistTemplates.status, "active")))
      .limit(1);
    if (!known) return { ok: false, error: "This checklist was not found." };
  }

  let id = v.id;
  let before: object | null = null;
  if (old) {
    before = { ruleName: old.ruleName, taskCategory: old.taskCategory, triggerEvent: old.triggerEvent, dueOffsetMinutes: old.dueOffsetMinutes, priority: old.priority, projectId: old.projectId, villaId: old.villaId, assignedTo: old.assignedTo, checklistTemplateKey: old.checklistTemplateKey };
    await db
      .update(bookingAutomationRules)
      .set({ ...row, organizationId, taskTypeKey: old.taskCategory === v.kind ? old.taskTypeKey : newType, updatedAt: new Date() })
      .where(mine);
  } else {
    const [made] = await db.insert(bookingAutomationRules).values({ ...row, organizationId, taskTypeKey: newType }).returning({ id: bookingAutomationRules.id });
    id = made.id;
  }
  await recordAuditEvent({
    organizationId,
    actorUserId: me?.id ?? null,
    action: v.id ? "automation.rule.update" : "automation.rule.create",
    entityType: "booking_automation_rule",
    entityId: id!,
    before,
    after: row,
  });
  refresh();
  return { ok: true };
}

/** Takes a rule off the list. Its tasks and its history stay. */
export async function removeTaskRuleAction(id: string): Promise<RuleResult> {
  await requirePermission("automation.write");
  const parsed = automationRuleIdSchema.safeParse({ id });
  const db = getDb();
  if (!parsed.success || !db) return { ok: false, error: "This rule is no longer there. Reload the page." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [row] = await db
    .update(bookingAutomationRules)
    .set({ status: "archived", organizationId, updatedAt: new Date() })
    .where(and(eq(bookingAutomationRules.id, parsed.data.id), ne(bookingAutomationRules.status, "archived"), automationRuleOwnedByOrg(organizationId)))
    .returning({ id: bookingAutomationRules.id, name: bookingAutomationRules.ruleName });
  if (!row) return { ok: false, error: "This rule is no longer there. Reload the page." };
  await recordAuditEvent({ organizationId, actorUserId: me?.id ?? null, action: "automation.rule.archive", entityType: "booking_automation_rule", entityId: row.id, before: { ruleName: row.name } });
  refresh();
  return { ok: true };
}

export async function runBookingAutomationActionForBooking(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("automation.write");
  const parsed = bookingIdSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Missing booking id." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  // TENANCY: verify the booking belongs to the caller's org before running
  // automation (which materialises operation_tasks into the booking's org).
  const [owned] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(bookings.id, parsed.data.bookingId),
        eq(bookings.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!owned) return { ok: false, error: "Booking not found." };
  const results = await runBookingAutomationForBooking(parsed.data.bookingId);
  const me = await getCurrentAppUser();
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "automation.run.for_booking",
    entityType: "booking",
    entityId: parsed.data.bookingId,
    after: {
      runs: results.length,
      created: results.filter((r) => r.status === "created").length,
    },
  });
  revalidatePath(`/dashboard/bookings/${parsed.data.bookingId}`);
  revalidatePath("/dashboard/operations");
  return { ok: true };
}

/** Applies the rules to the stays that are still ahead: for a new rule, or bookings that came before the rules. */
export async function runBookingAutomationForUpcomingBookingsAction(
  _prev: ActionResult | null,
  _formData: FormData,
): Promise<ActionResult> {
  await requirePermission("automation.write");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();

  // TENANCY: only the caller's own bookings.
  const ahead = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.organizationId, organizationId), gte(bookings.checkOut, baliDate()), inArray(bookings.status, ["tentative", "confirmed", "checked_in"])))
    .orderBy(asc(bookings.checkIn))
    .limit(200);
  for (const b of ahead) {
    await runBookingAutomationForBooking(b.id);
  }
  revalidatePath("/dashboard/integrations/automation");
  revalidatePath("/dashboard/operations");
  return { ok: true };
}

export async function seedDefaultBookingAutomationRulesAction(
  _prev: ActionResult | null,
  _formData: FormData,
): Promise<ActionResult> {
  await requirePermission("automation.write");
  const organizationId = await requireOrgId();
  const { createDefaultBookingAutomationRulesIfMissing } = await import("./services");
  await createDefaultBookingAutomationRulesIfMissing(organizationId, { again: true });
  revalidatePath("/dashboard/integrations/automation");
  return { ok: true };
}

const statusSchema = automationRuleIdSchema.extend({ on: z.enum(["true", "false"]) });

/** Pause or resume a company's own task rule. Platform default rules are read-only. */
export async function setBookingAutomationRuleStatusAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("automation.write");
  const parsed = statusSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const status = parsed.data.on === "true" ? "active" : "paused";
  const rows = await db
    .update(bookingAutomationRules)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(bookingAutomationRules.id, parsed.data.id), ne(bookingAutomationRules.status, "archived"), automationRuleOwnedByOrg(organizationId)))
    .returning({ id: bookingAutomationRules.id });
  if (rows.length === 0) return { ok: false, error: "Rule not found, or it is a standard rule that cannot be changed." };
  await recordAuditEvent({
    organizationId,
    actorUserId: me?.id ?? null,
    action: `automation.rule.${status}`,
    entityType: "booking_automation_rule",
    entityId: parsed.data.id,
  });
  revalidatePath("/dashboard/integrations/automation");
  revalidatePath("/dashboard/guest-journey/rules");
  return { ok: true };
}
