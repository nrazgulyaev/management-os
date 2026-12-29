"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb, rowsOf } from "@/lib/db/client";
import { guestJourneyRules } from "@/lib/db/schema/guest-journey";
import { messageTemplates } from "@/lib/db/schema/messaging";
import { villas, projects } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getWorkTools } from "@/features/workspace/tools";
import { filledFields } from "@/lib/forms/form-values-pure";
import type { ActionResult } from "@/features/projects/actions";
import type { ActionConfig, Conditions, Delay } from "./rules-pure";
import { automationFormSchema, journeyStageFor, RECIPES } from "./schema";
import { stopUnsent } from "./runner";

const LIST = "/dashboard/guest-journey/rules";

async function caller() {
  await requirePermission("guest_journey.write");
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  return { organizationId, userId: me?.id ?? null };
}

const offsetOf = (delay: Delay) => (delay.kind === "offset" ? delay.minutes : delay.days * 1440);

/** Creates or changes a rule. It is left as a draft: only the preview switches it on. */
export async function saveAutomationAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const { organizationId, userId } = await caller();
  const many = (name: string) => formData.getAll(name).map(String).filter(Boolean);
  const parsed = automationFormSchema.safeParse({
    ...filledFields(formData),
    villaIds: many("villaIds"),
    channels: many("channels"),
    languages: many("languages"),
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." };
  const v = parsed.data;
  const db = requireDb();

  if (v.villaIds.length) {
    const own = await db
      .select({ id: villas.id })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(and(eq(projects.organizationId, organizationId), inArray(villas.id, v.villaIds)));
    if (own.length !== new Set(v.villaIds).size) return { ok: false, error: "One of the villas was not found." };
  }
  if (v.action === "send_message" && v.templateId) {
    const [t] = await db
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(and(eq(messageTemplates.id, v.templateId), eq(messageTemplates.organizationId, organizationId), ne(messageTemplates.status, "archived")));
    if (!t) return { ok: false, error: "Template not found." };
  }
  if (v.action === "create_task" && v.assigneeId) {
    const [who] = rowsOf(await db.execute(sql`select 1 from app_users where id = ${v.assigneeId} and organization_id = ${organizationId}`));
    if (!who) return { ok: false, error: "Person not found." };
  }

  const sign = v.direction === "before" ? -1 : 1;
  const delay: Delay =
    v.delayMode === "clock"
      ? { kind: "clock", days: sign * v.value || 0, time: v.time }
      : { kind: "offset", minutes: sign * v.value * { minutes: 1, hours: 60, days: 1440 }[v.unit] || 0 };
  const conditions: Conditions = {
    ...(v.villaIds.length && { villaIds: v.villaIds }),
    ...(v.channels.length && { channels: v.channels }),
    ...(v.languages.length && { languages: v.languages }),
    ...(v.minNights && { minNights: v.minNights }),
    ...(v.maxNights && { maxNights: v.maxNights }),
    ...(v.guest !== "any" && { guest: v.guest }),
  };
  const config: ActionConfig =
    v.action === "send_message"
      ? { ...(v.templateId ? { templateId: v.templateId } : { text: v.text }), ...(v.asks && { asks: v.asks }) }
      : v.action === "create_task"
        ? { title: v.title, category: v.category, priority: v.priority, assigneeId: v.assigneeId ?? null }
        : { title: v.title, body: v.body };
  const row = {
    name: v.name,
    journeyStage: journeyStageFor(v.event, delay),
    triggerAnchor: v.event,
    offsetMinutes: offsetOf(delay),
    channel: "none",
    actionType: v.action,
    actionJson: config,
    conditionsJson: conditions,
    status: "draft",
    activatedAt: null,
    updatedAt: new Date(),
  };

  let id = v.id;
  if (id) {
    const mine = and(eq(guestJourneyRules.id, id), eq(guestJourneyRules.organizationId, organizationId), ne(guestJourneyRules.actionType, "suggestion"), ne(guestJourneyRules.status, "archived"));
    const [old] = await db.select({ payload: guestJourneyRules.payloadJson }).from(guestJourneyRules).where(mine);
    if (!old) return { ok: false, error: "Automation not found." };
    await db.update(guestJourneyRules).set({ ...row, payloadJson: { ...(old.payload as object | null), delay } }).where(mine);
    await stopUnsent(organizationId, { ruleId: id }, "The rule was changed.");
  } else {
    const [created] = await db
      .insert(guestJourneyRules)
      .values({ ...row, organizationId, ruleKey: `auto_${randomUUID()}`, payloadJson: { delay }, createdBy: userId })
      .returning({ id: guestJourneyRules.id });
    id = created.id;
  }
  await recordAuditEvent({
    organizationId,
    actorUserId: userId,
    action: v.id ? "guest_journey.automation.update" : "guest_journey.automation.create",
    entityType: "guest_journey_rule",
    entityId: id,
    after: { name: v.name, event: v.event, action: v.action, delay },
  });
  revalidatePath(LIST);
  revalidatePath(`${LIST}/${id}`);
  return { ok: true, redirectTo: `${LIST}/${id}` };
}

const activateSchema = z.object({ id: z.string().uuid(), version: z.string() });

/** `version` is what the preview showed: a rule changed since then has to be looked at again. */
export async function activateAutomationAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const { organizationId, userId } = await caller();
  const parsed = activateSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Open the preview again." };
  if (!(await getWorkTools(organizationId)).automations) return { ok: false, error: "Automations are switched off for your company." };
  const db = requireDb();
  const mine = and(eq(guestJourneyRules.id, parsed.data.id), eq(guestJourneyRules.organizationId, organizationId), ne(guestJourneyRules.actionType, "suggestion"));
  const [rule] = await db.select().from(guestJourneyRules).where(mine);
  if (!rule || rule.status === "archived") return { ok: false, error: "Automation not found." };
  if (rule.status === "active") return { ok: true };
  if (rule.updatedAt.toISOString() !== parsed.data.version) return { ok: false, error: "The rule changed since this preview. Reload the page and look again." };
  const now = new Date();
  await db.update(guestJourneyRules).set({ status: "active", activatedAt: now, updatedAt: now }).where(mine);
  await recordAuditEvent({ organizationId, actorUserId: userId, action: "guest_journey.automation.activate", entityType: "guest_journey_rule", entityId: rule.id });
  revalidatePath(LIST);
  revalidatePath(`${LIST}/${rule.id}`);
  return { ok: true };
}

/** A ready rule, saved as a draft. Asking twice opens the same one. */
export async function addRecipeAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const { organizationId, userId } = await caller();
  const recipe = RECIPES.find((r) => r.key === formData.get("recipe"));
  if (!recipe) return { ok: false, error: "Unknown recipe." };
  const db = requireDb();
  const id = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`recipe:${organizationId}:${recipe.key}`}))`);
    const [existing] = rowsOf<{ id: string }>(
      await tx.execute(sql`select id from guest_journey_rules where organization_id = ${organizationId} and status <> 'archived' and payload_json ->> 'recipe' = ${recipe.key} limit 1`),
    );
    if (existing) return existing.id;
    const [row] = await tx
      .insert(guestJourneyRules)
      .values({
        organizationId,
        ruleKey: `auto_${randomUUID()}`,
        name: recipe.name,
        journeyStage: journeyStageFor(recipe.event, recipe.delay),
        triggerAnchor: recipe.event,
        offsetMinutes: offsetOf(recipe.delay),
        channel: "none",
        actionType: recipe.action,
        actionJson: recipe.config,
        conditionsJson: recipe.conditions ?? {},
        payloadJson: { delay: recipe.delay, recipe: recipe.key },
        status: "draft",
        createdBy: userId,
      })
      .returning({ id: guestJourneyRules.id });
    return row.id;
  });
  await recordAuditEvent({ organizationId, actorUserId: userId, action: "guest_journey.automation.recipe", entityType: "guest_journey_rule", entityId: id, after: { recipe: recipe.key } });
  revalidatePath(LIST);
  return { ok: true, redirectTo: `${LIST}/${id}` };
}
