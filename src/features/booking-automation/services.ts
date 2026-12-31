import "server-only";

import { and, asc, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  bookingAutomationRules,
  bookingAutomationRuns,
} from "@/lib/db/schema/integrations";
import { bookings } from "@/lib/db/schema/bookings";
import { projects, villas } from "@/lib/db/schema/projects";
import { appUsers } from "@/lib/db/schema/identity";
import { requireOrgId } from "@/features/auth/require-org";
import {
  checklistTemplateItems,
  checklistTemplates,
  operationTaskTypes,
  operationTasks,
  taskChecklistItems,
  taskChecklists,
} from "@/lib/db/schema/operations";
import { recordAuditEvent } from "@/features/audit/services";
import { buildOpsCodeRandom, TASK_CODE_PREFIX } from "@/features/operations/codes";
import { templateItemRequiresPhoto } from "@/features/operations/checklists";
import { villaListingProfiles } from "@/lib/db/schema/channel-delivery";
import { getTurnoverPolicy, TURNOVER_POLICY_DEFAULTS } from "@/features/operations/turnover-policy";
import { listStaff } from "@/features/inbox/inbox-queries";
import { baliDate } from "@/lib/stay-dates";
import { automationDue, ruleAnchor } from "./due";
import { DEFAULT_RULES } from "./schema";
import type { WithSource } from "@/features/types";

export interface AutomationRuleRow {
  id: string;
  ruleName: string;
  triggerEvent: string;
  taskCategory: string;
  taskTypeKey: string | null;
  checklistTemplateKey: string | null;
  titleTemplate: string;
  dueOffsetMinutes: number;
  priority: string;
  status: string;
  villaCode: string | null;
  projectId: string | null;
  projectName: string | null;
  villaId: string | null;
  assignedTo: string | null;
  assigneeName: string | null;
  /** False for a standard rule of the platform, which a company cannot change. */
  own: boolean;
  createdAt: string;
}

export interface AutomationRunRow {
  id: string;
  bookingId: string;
  bookingCode: string | null;
  ruleId: string | null;
  ruleName: string | null;
  taskId: string | null;
  taskCode: string | null;
  runStatus: string;
  reason: string | null;
  createdAt: string;
}

export async function listBookingAutomationRules(): Promise<WithSource<AutomationRuleRow>[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  const rows = await db
    .select({
      r: bookingAutomationRules,
      villaCode: villas.unitCode,
      projectName: projects.name,
      assigneeName: appUsers.fullName,
    })
    .from(bookingAutomationRules)
    .leftJoin(villas, eq(villas.id, bookingAutomationRules.villaId))
    .leftJoin(projects, eq(projects.id, bookingAutomationRules.projectId))
    .leftJoin(appUsers, and(eq(appUsers.id, bookingAutomationRules.assignedTo), eq(appUsers.organizationId, organizationId)))
    // TENANCY: the caller's own rules plus the read-only platform defaults.
    .where(and(ne(bookingAutomationRules.status, "archived"), automationRuleAppliesToOrg(organizationId)))
    .orderBy(asc(bookingAutomationRules.ruleName));
  return rows.map((r) => ({
    source: "db" as const,
    id: r.r.id,
    ruleName: r.r.ruleName,
    triggerEvent: r.r.triggerEvent,
    taskCategory: r.r.taskCategory,
    taskTypeKey: r.r.taskTypeKey,
    checklistTemplateKey: r.r.checklistTemplateKey,
    titleTemplate: r.r.titleTemplate,
    dueOffsetMinutes: r.r.dueOffsetMinutes,
    priority: r.r.priority,
    status: r.r.status,
    villaCode: r.villaCode ?? null,
    projectId: r.r.projectId,
    projectName: r.projectName ?? null,
    villaId: r.r.villaId,
    assignedTo: r.r.assignedTo,
    assigneeName: r.assigneeName ?? null,
    own: Boolean(r.r.organizationId ?? r.r.projectId ?? r.r.villaId ?? r.r.assignedTo),
    createdAt: r.r.createdAt.toISOString(),
  }));
}

/** What the form of a rule offers to choose from. */
export async function listTaskRuleOptions(organizationId: string) {
  const db = getDb();
  const policy = await getTurnoverPolicy(organizationId);
  const times = { checkIn: policy.checkinTime, checkOut: policy.checkoutTime };
  if (!db) return { projects: [], villas: [], staff: [], checklists: [], times };
  const [places, staff, checklists] = await Promise.all([
    db
      .select({ id: villas.id, code: villas.unitCode, projectId: projects.id, project: projects.name })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(and(eq(projects.organizationId, organizationId), ne(villas.status, "archived")))
      .orderBy(asc(projects.name), asc(villas.unitCode)),
    listStaff(organizationId),
    // Checklists are one catalogue for the platform.
    db.select({ key: checklistTemplates.key, name: checklistTemplates.name }).from(checklistTemplates).where(eq(checklistTemplates.status, "active")).orderBy(asc(checklistTemplates.name)),
  ]);
  return {
    projects: [...new Map(places.map((p) => [p.projectId, { id: p.projectId, name: p.project }])).values()],
    villas: places.map((p) => ({ id: p.id, name: `${p.code}, ${p.project}` })),
    staff,
    checklists,
    times,
  };
}

export async function listBookingAutomationRuns(opts?: {
  bookingId?: string;
}): Promise<WithSource<AutomationRunRow>[]> {
  const db = getDb();
  if (!db) return [];
  const organizationId = await requireOrgId();
  // TENANCY: scope strictly to the caller's org. Every writer of
  // booking_automation_runs stamps `booking.organizationId` (NOT NULL) on
  // insert (see runBookingAutomationForBooking) and there is no seed/cron
  // path that writes NULL-org run rows, so the prior `isNull` tolerance only
  // leaked legacy pre-0154 rows (already backfilled) to every tenant.
  const orgFilter = eq(bookingAutomationRuns.organizationId, organizationId);
  const rows = await db
    .select({
      run: bookingAutomationRuns,
      ruleName: bookingAutomationRules.ruleName,
      bookingCode: bookings.bookingCode,
      taskCode: operationTasks.taskCode,
    })
    .from(bookingAutomationRuns)
    .leftJoin(
      bookingAutomationRules,
      eq(bookingAutomationRules.id, bookingAutomationRuns.ruleId),
    )
    .leftJoin(bookings, eq(bookings.id, bookingAutomationRuns.bookingId))
    .leftJoin(operationTasks, eq(operationTasks.id, bookingAutomationRuns.taskId))
    .where(
      opts?.bookingId
        ? and(eq(bookingAutomationRuns.bookingId, opts.bookingId), orgFilter)
        : orgFilter,
    )
    .orderBy(desc(bookingAutomationRuns.createdAt))
    .limit(200);
  return rows.map((r) => ({
    source: "db" as const,
    id: r.run.id,
    bookingId: r.run.bookingId,
    bookingCode: r.bookingCode ?? null,
    ruleId: r.run.ruleId,
    ruleName: r.ruleName ?? null,
    taskId: r.run.taskId,
    taskCode: r.taskCode ?? null,
    runStatus: r.run.runStatus,
    reason: r.run.reason,
    createdAt: r.run.createdAt.toISOString(),
  }));
}

// Title interpolation lives in a pure module so tests can import it without
// dragging in this `server-only` file. Re-export for callers.
import { applyTitleTemplate, type TitleContext } from "./title";
import { automationRuleAppliesToOrg } from "./rule-scope";
export { applyTitleTemplate };
export type { TitleContext };

// -----------------------------------------------------------------------------
// Default rule seeder — idempotent.
// -----------------------------------------------------------------------------

/** `again`: somebody asks for them, so rules that were removed do not count. */
export async function createDefaultBookingAutomationRulesIfMissing(
  organizationId?: string,
  opts: { again?: boolean } = {},
): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  const orgId = organizationId ?? (await requireOrgId());
  // TENANCY: count the rules that fire for this company, so a
  // fresh tenant still seeds its defaults once another org has seeded.
  const [existing] = await db
    .select({ count: sql<number>`count(*)` })
    .from(bookingAutomationRules)
    .where(and(automationRuleAppliesToOrg(orgId), opts.again ? ne(bookingAutomationRules.status, "archived") : undefined));
  if (Number(existing?.count ?? 0) > 0) return 0;
  await db.insert(bookingAutomationRules).values(
    DEFAULT_RULES.map((r) => ({
      organizationId: orgId,
      ruleName: r.ruleName,
      triggerEvent: r.triggerEvent,
      taskCategory: r.taskCategory,
      taskTypeKey: r.taskTypeKey,
      checklistTemplateKey: r.checklistTemplateKey,
      titleTemplate: r.titleTemplate,
      dueOffsetMinutes: r.dueOffsetMinutes,
      priority: r.priority,
    })),
  );
  return DEFAULT_RULES.length;
}

// -----------------------------------------------------------------------------
// Run automation for a booking
// -----------------------------------------------------------------------------

export interface AutomationRunResult {
  ruleId: string;
  status: "created" | "skipped" | "failed";
  taskId?: string;
  reason?: string;
}

/** The person, if they work in this company now. */
export async function activeStaff(organizationId: string, userId: string): Promise<string | null> {
  const [row] = await getDb()!
    .select({ id: appUsers.id })
    .from(appUsers)
    .where(and(eq(appUsers.id, userId), eq(appUsers.organizationId, organizationId), eq(appUsers.status, "active")))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Apply every active rule to the booking. Idempotent: a (booking, rule) pair
 * has at most one row in `booking_automation_runs`, enforced by a partial
 * unique index, and the row is written before the task.
 *
 * Skips rules for other villas and projects, and tasks whose day is over.
 */
export async function runBookingAutomationForBooking(
  bookingId: string,
): Promise<AutomationRunResult[]> {
  const db = getDb();
  if (!db) return [];

  const [booking] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);
  if (!booking) return [];

  // A company's first booking installs the standard rules (checkout cleaning,
  // arrival inspection) if it has never had any — so cleaning tasks appear
  // without anyone having to press "Seed default rules". Idempotent: a company
  // that archived/edited its rules keeps them untouched.
  if (booking.organizationId) {
    try {
      await createDefaultBookingAutomationRulesIfMissing(booking.organizationId);
    } catch (e) {
      console.warn("[booking-automation] default rule seeding failed", e);
    }
  }

  const [villa] = await db
    .select()
    .from(villas)
    .where(eq(villas.id, booking.villaId))
    .limit(1);

  // TENANCY: only the booking company's rules and the platform defaults.
  const rules = await db
    .select()
    .from(bookingAutomationRules)
    .where(
      and(
        eq(bookingAutomationRules.status, "active"),
        inArray(bookingAutomationRules.triggerEvent, ["booking_created", "checkin_due", "checkout_due"]),
        automationRuleAppliesToOrg(booking.organizationId),
      ),
    );

  // The rule of one villa goes before the rule of its project, and that before the common one.
  const width = (r: (typeof rules)[number]) => (r.villaId ? 0 : r.projectId ? 1 : 2);
  rules.sort((a, b) => width(a) - width(b) || a.createdAt.getTime() - b.createdAt.getTime());

  const results: AutomationRunResult[] = [];
  const today = baliDate();
  const times = await stayClock(booking);

  for (const rule of rules) {
    // Villa / project scoping.
    if (rule.villaId && rule.villaId !== booking.villaId) continue;
    if (rule.projectId && villa && rule.projectId !== villa.projectId) continue;

    // Idempotency: skip if a row already exists for this (booking, rule).
    const [existingRun] = await db
      .select()
      .from(bookingAutomationRuns)
      .where(
        and(
          eq(bookingAutomationRuns.bookingId, bookingId),
          eq(bookingAutomationRuns.ruleId, rule.id),
        ),
      )
      .limit(1);
    // Left to another cleaning that was cancelled since: this booking needs its own after all.
    const [gone] =
      existingRun?.runStatus === "skipped" && existingRun.taskId
        ? await db.select({ id: operationTasks.id }).from(operationTasks).where(and(eq(operationTasks.id, existingRun.taskId), eq(operationTasks.status, "cancelled"))).limit(1)
        : [];
    if (existingRun && gone) await db.delete(bookingAutomationRuns).where(eq(bookingAutomationRuns.id, existingRun.id));
    else if (existingRun) {
      results.push({
        ruleId: rule.id,
        status: existingRun.runStatus as "created" | "skipped" | "failed",
        taskId: existingRun.taskId ?? undefined,
        reason: existingRun.reason ?? "already executed",
      });
      continue;
    }

    const when = automationDue(booking, rule, times);
    if (when.day < today) continue;

    // Written first, so that two runs at the same moment cannot both make the task.
    const [run] = await db
      .insert(bookingAutomationRuns)
      // TENANCY: run row inherits the booking's org (migration 0154).
      .values({ organizationId: booking.organizationId, bookingId, ruleId: rule.id, runStatus: "failed", reason: "The work was interrupted" })
      .onConflictDoNothing()
      .returning({ id: bookingAutomationRuns.id });
    if (!run) continue;

    try {
      const result = await materialiseRule(rule, booking, villa?.unitCode ?? null, when);
      results.push(result);

      await db
        .update(bookingAutomationRuns)
        .set({ taskId: result.taskId ?? null, runStatus: result.status, reason: result.reason ?? null })
        .where(eq(bookingAutomationRuns.id, run.id));

      await recordAuditEvent({
        actorUserId: null,
        action: `automation.${result.status}`,
        entityType: "booking_automation_run",
        entityId: result.taskId ?? rule.id,
        after: {
          bookingId,
          ruleId: rule.id,
          ruleName: rule.ruleName,
          taskId: result.taskId ?? null,
          reason: result.reason ?? null,
        },
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "automation failure";
      await db.update(bookingAutomationRuns).set({ reason: message.slice(0, 500) }).where(eq(bookingAutomationRuns.id, run.id));
      results.push({ ruleId: rule.id, status: "failed", reason: message });
    }
  }

  return results;
}

/** The villa's own times first, then the company's turnover policy. */
async function stayClock(booking: typeof bookings.$inferSelect): Promise<{ checkIn: string; checkOut: string }> {
  const db = getDb()!;
  const policy = booking.organizationId ? await getTurnoverPolicy(booking.organizationId) : TURNOVER_POLICY_DEFAULTS;
  const [listing] = booking.organizationId
    ? await db
        .select({ checkIn: villaListingProfiles.checkInFrom, checkOut: villaListingProfiles.checkOutUntil })
        .from(villaListingProfiles)
        .where(and(eq(villaListingProfiles.villaId, booking.villaId), eq(villaListingProfiles.organizationId, booking.organizationId)))
        .limit(1)
    : [];
  return { checkIn: listing?.checkIn ?? policy.checkinTime, checkOut: listing?.checkOut ?? policy.checkoutTime };
}

async function materialiseRule(
  rule: typeof bookingAutomationRules.$inferSelect,
  booking: typeof bookings.$inferSelect,
  villaCode: string | null,
  { day, dueAt }: { day: string; dueAt: Date },
): Promise<AutomationRunResult> {
  const db = getDb();
  if (!db) return { ruleId: rule.id, status: "failed", reason: "DB unavailable" };

  // Resolve the optional task type / checklist template by key.
  let taskTypeId: string | null = null;
  if (rule.taskTypeKey) {
    const [tt] = await db
      .select({ id: operationTaskTypes.id })
      .from(operationTaskTypes)
      .where(eq(operationTaskTypes.key, rule.taskTypeKey))
      .limit(1);
    taskTypeId = tt?.id ?? null;
  }

  let templateId: string | null = null;
  if (rule.checklistTemplateKey) {
    const [tpl] = await db
      .select({ id: checklistTemplates.id })
      .from(checklistTemplates)
      .where(eq(checklistTemplates.key, rule.checklistTemplateKey))
      .limit(1);
    templateId = tpl?.id ?? null;
  }

  // One villa gets one cleaning a day and one per check-out, whoever asked for it:
  // a person, the cleaning plan, a guest automation or another rule.
  const cleaning = rule.taskCategory === "housekeeping";
  if (cleaning || taskTypeId) {
    const sameDay = eq(operationTasks.scheduledFor, day);
    const [dupTask] = await db
      .select({ id: operationTasks.id })
      .from(operationTasks)
      .where(
        and(
          eq(operationTasks.organizationId, booking.organizationId),
          eq(operationTasks.villaId, booking.villaId),
          ne(operationTasks.status, "cancelled"),
          cleaning ? eq(operationTasks.category, "housekeeping") : eq(operationTasks.taskTypeId, taskTypeId!),
          cleaning && ruleAnchor(rule) === "check-out" ? or(sameDay, and(eq(operationTasks.bookingId, booking.id), gte(operationTasks.scheduledFor, booking.checkOut))) : sameDay,
        ),
      )
      .limit(1);
    if (dupTask) {
      return {
        ruleId: rule.id,
        status: "skipped",
        taskId: dupTask.id,
        reason: "matching task already exists",
      };
    }
  }

  const assignee = rule.assignedTo ? await activeStaff(booking.organizationId, rule.assignedTo) : null;

  const title = applyTitleTemplate(rule.titleTemplate, {
    villa: villaCode,
    checkout_date: booking.checkOut,
    checkin_date: booking.checkIn,
    booking_code: booking.bookingCode,
  });

  // Not a count of the day's tasks: after one is deleted the next number is taken, and the cleaning would be lost.
  const taskCode = buildOpsCodeRandom(TASK_CODE_PREFIX);

  const [task] = await db
    .insert(operationTasks)
    .values({
      organizationId: booking.organizationId,
      taskCode,
      title,
      // Rules may say "concierge"; tasks file that under guest requests.
      category: rule.taskCategory === "concierge" ? "guest_request" : rule.taskCategory,
      priority: rule.priority,
      source: "booking",
      taskTypeId,
      villaId: booking.villaId,
      bookingId: booking.id,
      scheduledFor: day,
      dueAt,
      status: assignee ? "scheduled" : "open",
      // Somebody who has left gets nothing; the task stays open.
      assignedTo: assignee,
    })
    .returning({ id: operationTasks.id });

  // Attach checklist if a template resolved.
  if (templateId) {
    const [checklist] = await db
      .insert(taskChecklists)
      .values({ taskId: task.id, templateId, status: "open" })
      .returning({ id: taskChecklists.id });

    const items = await db
      .select()
      .from(checklistTemplateItems)
      .where(eq(checklistTemplateItems.templateId, templateId));

    if (items.length > 0) {
      await db.insert(taskChecklistItems).values(
        items.map((it) => ({
          checklistId: checklist.id,
          templateItemId: it.id,
          section: it.section,
          label: it.label,
          itemType: it.itemType,
          isRequired: it.isRequired,
          sortOrder: it.sortOrder,
          photoRequired: templateItemRequiresPhoto(it.itemType),
          status: "pending",
        })),
      );
    }
  }

  return { ruleId: rule.id, status: "created", taskId: task.id };
}
