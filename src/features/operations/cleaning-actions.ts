"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { getCurrentUserContext, hasPermission, requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { runBookingAutomationForBooking } from "@/features/booking-automation/services";
import { getDb } from "@/lib/db/client";
import { isUniqueViolation } from "@/lib/db/errors";
import { operationTasks, taskChecklistItems, taskChecklists } from "@/lib/db/schema/operations";
import { villas } from "@/lib/db/schema/projects";
import { baliDate } from "@/lib/stay-dates";
import { anchorsInOrg } from "@/lib/tenancy/ownership";
import { updateChecklistItemAction, updateOperationTaskStatusAction } from "./actions";
import { attachCheckoutChecklist } from "./cleaning-checklist";
import { applyCleaningPlan, loadCleaningPlan, syncBoardAssignee, tellCleaner, tellManagers } from "./cleaning-plan";
import { cleanerFits, type CleanerFit } from "./cleaning-plan-pure";
import { buildTaskCode } from "./codes";
import { nextDailyCounter } from "./services";

export type CleaningResult = { ok: true; message: string } | { ok: false; error: string };

const isoDay = z.string().regex(/^\d{4}-\d\d-\d\d$/);

/** The front desk and the managers may ask for a cleaning; only managers choose the person. */
async function mayOrder(): Promise<void> {
  const ctx = await getCurrentUserContext();
  await requirePermission(hasPermission(ctx, "operations.assign") ? "operations.assign" : "front_office.write");
}

function refresh() {
  for (const p of ["/dashboard/front-office", "/dashboard/front-office/readiness", "/dashboard/operations", "/dashboard/operations/housekeeping", "/dashboard/operations/turnovers", "/field"]) {
    revalidatePath(p);
  }
}

/** Gives out everything that has no cleaner yet and moves planned times to where the guests are now. */
export async function planDayAction(input: { day: string }): Promise<CleaningResult> {
  await mayOrder();
  const day = isoDay.safeParse(input.day);
  if (!day.success || day.data < baliDate()) return { ok: false, error: "This day is over." };
  const me = await getCurrentAppUser();
  const r = await applyCleaningPlan(await requireOrgId(), day.data, { handmade: "give", actorUserId: me?.id });
  refresh();
  const parts = [r.given > 0 && `${r.given} given out`, r.moved > 0 && `${r.moved} moved`, r.cancelled > 0 && `${r.cancelled} cancelled`].filter(Boolean);
  return { ok: true, message: parts.length > 0 ? `Cleanings: ${parts.join(", ")}.` : "The plan is up to date." };
}

const orderSchema = z.object({
  villaId: z.string().uuid(),
  day: isoDay,
  bookingId: z.string().uuid().nullish(),
  urgent: z.boolean().default(false),
  note: z.string().trim().max(500).default(""),
});

/** Somebody asks for a villa to be cleaned: the task is made, gets its checklist and goes to a cleaner. */
export async function orderCleaningAction(input: z.input<typeof orderSchema>): Promise<CleaningResult> {
  await mayOrder();
  const parsed = orderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick a villa and a day." };
  const d = parsed.data;
  if (d.day < baliDate()) return { ok: false, error: "This day is over." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  if (!(await anchorsInOrg(db, { villaId: d.villaId, bookingId: d.bookingId }, organizationId))) return { ok: false, error: "Villa not found." };
  const me = await getCurrentAppUser();

  const open = async () =>
    (
      await db
        .select({ id: operationTasks.id })
        .from(operationTasks)
        .where(
          and(
            eq(operationTasks.organizationId, organizationId),
            eq(operationTasks.villaId, d.villaId),
            eq(operationTasks.category, "housekeeping"),
            eq(operationTasks.scheduledFor, d.day),
            inArray(operationTasks.status, ["open", "scheduled", "in_progress", "blocked", "needs_review"]),
          ),
        )
        .limit(1)
    )[0]?.id;

  // The company's own check-out rules come first; they know the task type and the checklist.
  if (d.bookingId && !(await open())) await runBookingAutomationForBooking(d.bookingId);
  let taskId = d.bookingId ? await open() : undefined;
  if (taskId) {
    if (d.urgent || d.note) {
      await db
        .update(operationTasks)
        .set({ ...(d.urgent ? { priority: "urgent" } : {}), ...(d.note ? { description: d.note } : {}), updatedAt: new Date() })
        .where(and(eq(operationTasks.id, taskId), eq(operationTasks.organizationId, organizationId)));
    }
  } else {
    // The code is counted, so two orders at the same moment can pick the same one.
    for (let n = 0; !taskId; n++) {
      try {
        const [made] = await db
          .insert(operationTasks)
          .values({
            organizationId,
            taskCode: buildTaskCode((await nextDailyCounter("OPS")) + n),
            title: "Villa cleaning",
            description: d.note || null,
            category: "housekeeping",
            priority: d.urgent ? "urgent" : "normal",
            source: d.bookingId ? "booking" : "manual",
            villaId: d.villaId,
            bookingId: d.bookingId ?? null,
            scheduledFor: d.day,
            createdBy: me?.id ?? null,
          })
          .returning({ id: operationTasks.id });
        taskId = made.id;
      } catch (e) {
        if (n >= 4 || !isUniqueViolation(e)) throw e;
      }
    }
    await recordAuditEvent({ organizationId, actorUserId: me?.id ?? null, action: "operations.task.create", entityType: "operation_task", entityId: taskId, after: { ordered: true, day: d.day, urgent: d.urgent } });
  }
  await attachCheckoutChecklist(db, organizationId, taskId);
  await applyCleaningPlan(organizationId, d.day, { actorUserId: me?.id, handmade: "retime", also: taskId });
  refresh();

  const plan = await loadCleaningPlan(organizationId, d.day);
  const slot = plan.slots.find((s) => s.taskId === taskId);
  const name = plan.cleaners.find((c) => c.id === slot?.cleanerId)?.name;
  return { ok: true, message: slot && name ? `${name} has the task and starts at ${hhmm(slot.start)}.` : "The task is made. No cleaner is on the team yet, so nobody has it." };
}

const hhmm = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(11, 16);

export interface FitChoice extends CleanerFit {
  name: string;
  /** Codes of the villas behind `first.moved`, in the same order. */
  movedVillas: string[];
}

/** How the day of every cleaner would look with this task in it. */
export async function cleanerChoicesAction(input: { taskId: string }): Promise<{ ok: true; day: string; current: string | null; choices: FitChoice[] } | { ok: false; error: string }> {
  await requirePermission("operations.assign");
  const found = await loadForTask(input.taskId);
  if (!found) return { ok: false, error: "This task is already finished or its day is over." };
  const { plan, task } = found;
  const code = new Map(plan.villas.map((v) => [v.villaId, v.villaCode]));
  const name = new Map(plan.cleaners.map((c) => [c.id, c.name]));
  const choices = cleanerFits(plan.input, plan.tasks, plan.cleaners, plan.clock, task.id).map((f) => ({
    ...f,
    name: name.get(f.cleanerId) ?? "Cleaner",
    movedVillas: f.first.moved.map((m) => code.get(m.villaId) ?? "Villa"),
  }));
  return { ok: true, day: plan.day, current: task.cleanerId, choices };
}

/** Gives a cleaning to a person. `first`: ahead of their other work, which moves to make room. */
export async function giveCleaningAction(input: { taskId: string; cleanerId: string; first: boolean }): Promise<CleaningResult> {
  await requirePermission("operations.assign");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const found = await loadForTask(input.taskId);
  if (!found) return { ok: false, error: "This task is already finished or its day is over." };
  const { plan, task } = found;
  const cleaner = plan.cleaners.find((c) => c.id === input.cleanerId);
  if (!cleaner) return { ok: false, error: "This person is not on the cleaning team." };
  const me = await getCurrentAppUser();

  const [row] = await db
    .update(operationTasks)
    .set({ assignedTo: cleaner.id, ...(task.status === "open" ? { status: "scheduled" } : {}), ...(input.first ? { priority: "urgent" } : {}), updatedAt: new Date() })
    .where(and(eq(operationTasks.id, task.id), eq(operationTasks.organizationId, organizationId), inArray(operationTasks.status, ["open", "scheduled", "blocked"])))
    .returning({ id: operationTasks.id });
  if (!row) return { ok: false, error: "The cleaning has already started." };
  await recordAuditEvent({
    organizationId,
    actorUserId: me?.id ?? null,
    action: "operations.task.assign",
    entityType: "operation_task",
    entityId: task.id,
    before: { assignedTo: task.cleanerId },
    after: { assignedTo: cleaner.id, first: input.first },
  });
  await syncBoardAssignee(db, task.villaId, plan.day, cleaner.id);
  await applyCleaningPlan(organizationId, plan.day, { actorUserId: me?.id, handmade: "retime" });

  const after = await loadCleaningPlan(organizationId, plan.day);
  const slot = after.slots.find((s) => s.taskId === task.id);
  const villa = after.villas.find((v) => v.villaId === task.villaId)?.villaCode ?? "Villa";
  if (slot) await tellCleaner({ organizationId, taskId: task.id, cleanerId: cleaner.id, villa, day: plan.day, start: slot.start, end: slot.end });
  refresh();
  return { ok: true, message: `${cleaner.name} cleans ${villa}${slot ? `, ${hhmm(slot.start)} to ${hhmm(slot.end)}` : ""}.` };
}

async function loadForTask(taskId: string) {
  const db = getDb();
  if (!db || !z.string().uuid().safeParse(taskId).success) return null;
  const organizationId = await requireOrgId();
  const [row] = await db
    .select({ day: operationTasks.scheduledFor })
    .from(operationTasks)
    .where(and(eq(operationTasks.id, taskId), eq(operationTasks.organizationId, organizationId)))
    .limit(1);
  if (!row) return null;
  const today = baliDate();
  // Unfinished work of earlier days is part of today's plan.
  const plan = await loadCleaningPlan(organizationId, row.day && row.day > today ? row.day : today);
  const task = plan.tasks.find((t) => t.id === taskId);
  return task && ["todo", "blocked"].includes(task.state) ? { plan, task } : null;
}

const problemSchema = z.object({
  taskId: z.string().uuid(),
  itemId: z.string().uuid().optional(),
  reason: z.string().trim().max(120).default(""),
  text: z.string().trim().max(500).default(""),
});

/** A cleaner reports a problem from the phone: on one line of the checklist, or one that stops the work. Managers are told at once. */
export async function reportCleaningProblemAction(input: z.input<typeof problemSchema>): Promise<CleaningResult> {
  const ctx = await requirePermission("operations.write");
  const parsed = problemSchema.safeParse(input);
  const said = parsed.success ? [parsed.data.reason, parsed.data.text].filter(Boolean).join(". ") : "";
  if (!parsed.success || !said) return { ok: false, error: "Say what is wrong." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [task] = await db
    .select({ id: operationTasks.id, assignedTo: operationTasks.assignedTo, category: operationTasks.category, title: operationTasks.title, villa: villas.unitCode })
    .from(operationTasks)
    .leftJoin(villas, eq(villas.id, operationTasks.villaId))
    .where(and(eq(operationTasks.id, parsed.data.taskId), eq(operationTasks.organizationId, organizationId)))
    .limit(1);
  if (!task || (task.assignedTo !== me?.id && !hasPermission(ctx, "operations.assign"))) return { ok: false, error: "Task not found." };

  const form = new FormData();
  let where = "";
  if (parsed.data.itemId) {
    const [item] = await db
      .select({ label: taskChecklistItems.label })
      .from(taskChecklistItems)
      .innerJoin(taskChecklists, eq(taskChecklists.id, taskChecklistItems.checklistId))
      .where(and(eq(taskChecklistItems.id, parsed.data.itemId), eq(taskChecklists.taskId, task.id)))
      .limit(1);
    if (!item) return { ok: false, error: "Checklist item not found." };
    where = `${item.label}: `;
    form.set("itemId", parsed.data.itemId);
    form.set("status", "failed");
  } else {
    form.set("id", task.id);
    form.set("status", "blocked");
  }
  form.set("notes", said);
  const r = parsed.data.itemId ? await updateChecklistItemAction(null, form) : await updateOperationTaskStatusAction(null, form);
  if (!r.ok) return { ok: false, error: r.error };
  const cleaning = task.category === "housekeeping";
  const work = cleaning ? "cleaning" : task.title;
  await tellManagers({ organizationId, taskId: task.id, href: cleaning ? undefined : `/dashboard/operations/tasks/${task.id}`, key: `${parsed.data.itemId ?? "stopped"}:${new Date().toISOString().slice(0, 13)}`, title: `${task.villa ?? "Villa"}: ${parsed.data.itemId ? `problem found during ${work}` : `${work} has stopped`}`, body: `${me?.fullName ?? "Staff"}. ${where}${said}` });
  refresh();
  return { ok: true, message: "Sent." };
}
