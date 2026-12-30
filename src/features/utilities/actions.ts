"use server";

import { revalidatePath } from "next/cache";
import { and, eq, desc, inArray, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  utilityAccounts,
  utilityReadings,
  utilityPaymentReminders,
  maintenanceRiskEvents,
} from "@/lib/db/schema/maintenance-intelligence";
import { expenseLines } from "@/lib/db/schema/finance";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { bearerColumns } from "@/features/expenses/expense-types";
import {
  classifyUtilityBalance,
  balanceLevelToRiskType,
  levelToSeverity,
} from "./risk-pure";
import {
  createPaymentReminderSchema,
  createUtilityAccountSchema,
  markPaymentPaidSchema,
  recordUtilityReadingSchema,
  updateUtilityAccountSchema,
} from "./schema";
import type { ActionResult } from "@/features/projects/actions";
import { formatMoneyMinor } from "@/lib/money";
import { baliDate } from "@/lib/stay-dates";
import { officeInCharge } from "./services";
import { billBearer, expenseTypeOf, kindName } from "./words";

const seen = () => revalidatePath("/dashboard/utilities", "layout");

// -----------------------------------------------------------------------------
// Accounts
// -----------------------------------------------------------------------------

function parseAccountForm(form: FormData) {
  const raw = Object.fromEntries(form.entries());
  return {
    villaId: raw.villaId || null,
    projectId: raw.projectId || null,
    utilityType: raw.utilityType,
    providerName: raw.providerName || null,
    accountNumber: raw.accountNumber || null,
    serves: raw.serves || undefined,
    tokenMeter: raw.tokenMeter === "on" || raw.tokenMeter === "true",
    billingCycleDay: raw.billingCycleDay ? Number(raw.billingCycleDay) : null,
    currency: raw.currency || "IDR",
    averageMonthlyCostMinor: raw.averageMonthlyCostMinor
      ? Number(raw.averageMonthlyCostMinor)
      : null,
    lowBalanceThresholdMinor: raw.lowBalanceThresholdMinor
      ? Number(raw.lowBalanceThresholdMinor)
      : null,
    criticalBalanceThresholdMinor: raw.criticalBalanceThresholdMinor
      ? Number(raw.criticalBalanceThresholdMinor)
      : null,
    notes: raw.notes || null,
  };
}

/** The villa or complex must belong to the company; a villa brings its complex with it. */
async function placeOf(organizationId: string, villaId: string | null | undefined, projectId: string | null | undefined): Promise<{ villaId: string | null; projectId: string | null } | null> {
  const db = getDb()!;
  if (villaId) {
    const [v] = await db.select({ projectId: villas.projectId }).from(villas).innerJoin(projects, eq(projects.id, villas.projectId)).where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId))).limit(1);
    return v ? { villaId, projectId: v.projectId } : null;
  }
  if (!projectId) return { villaId: null, projectId: null };
  const [p] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId))).limit(1);
  return p ? { villaId: null, projectId } : null;
}

const accountFields = (v: ReturnType<typeof createUtilityAccountSchema.parse>) => ({
  utilityType: v.utilityType,
  providerName: v.providerName ?? null,
  accountNumber: v.accountNumber ?? null,
  tokenMeter: v.tokenMeter ?? false,
  billingCycleDay: v.billingCycleDay ?? null,
  currency: v.currency,
  averageMonthlyCostMinor: v.averageMonthlyCostMinor ?? null,
  lowBalanceThresholdMinor: v.lowBalanceThresholdMinor ?? null,
  criticalBalanceThresholdMinor: v.criticalBalanceThresholdMinor ?? null,
  notes: v.notes ?? null,
});

export async function createUtilityAccountAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { accountId?: string }> {
  await requirePermission("utilities.write");
  const parsed = createUtilityAccountSchema.safeParse(parseAccountForm(formData));
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();

  const place = await placeOf(organizationId, parsed.data.villaId, parsed.data.projectId);
  if (!place) return { ok: false, error: "Choose a villa or a complex of your company." };

  const [row] = await db
    .insert(utilityAccounts)
    .values({ organizationId, ...place, ...accountFields(parsed.data), serves: place.villaId ? "common" : (parsed.data.serves ?? "common") })
    .returning({ id: utilityAccounts.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "utilities.account.create",
    entityType: "utility_account",
    entityId: row!.id,
    after: {
      utilityType: parsed.data.utilityType,
      villaId: parsed.data.villaId ?? null,
    },
  });

  seen();
  return { ok: true, accountId: row!.id };
}

/** Changes everything but the place: readings and bills already belong to the villa. */
export async function updateUtilityAccountAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await requirePermission("utilities.write");
  const parsed = updateUtilityAccountSchema.safeParse({ ...parseAccountForm(formData), id: formData.get("id") });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the fields." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const mine = and(eq(utilityAccounts.id, parsed.data.id), eq(utilityAccounts.organizationId, organizationId));
  const [before] = await db.select().from(utilityAccounts).where(mine).limit(1);
  if (!before) return { ok: false, error: "This account is not in your company." };
  const after = { ...accountFields(parsed.data), serves: before.villaId ? before.serves : (parsed.data.serves ?? before.serves) };
  await db.update(utilityAccounts).set({ ...after, updatedAt: new Date() }).where(mine);
  await recordAuditEvent({ actorUserId: me?.id ?? null, action: "utilities.account.update", entityType: "utility_account", entityId: before.id, before: { utilityType: before.utilityType, serves: before.serves, accountNumber: before.accountNumber, tokenMeter: before.tokenMeter }, after: { utilityType: after.utilityType, serves: after.serves, accountNumber: after.accountNumber, tokenMeter: after.tokenMeter } });
  seen();
  return { ok: true };
}

/** A closed account keeps its readings and bills, but nobody is asked to read or pay it. */
export async function setUtilityAccountStatusAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await requirePermission("utilities.write");
  const id = String(formData.get("id") ?? "");
  const status = formData.get("status") === "active" ? "active" : "archived";
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const [row] = await db
    .update(utilityAccounts)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(utilityAccounts.id, id), eq(utilityAccounts.organizationId, organizationId)))
    .returning({ id: utilityAccounts.id });
  if (!row) return { ok: false, error: "This account is not in your company." };
  if (status === "archived") await closeRisks(organizationId, id, null);
  await recordAuditEvent({ actorUserId: me?.id ?? null, action: `utilities.account.${status === "active" ? "reopen" : "archive"}`, entityType: "utility_account", entityId: id });
  seen();
  return { ok: true };
}

/** Warnings of an account that no longer hold: all of them, or all but `keep`. */
async function closeRisks(organizationId: string, accountId: string, keep: string | null, types: string[] = ["utility_low_balance", "utility_critical_balance", "no_recent_reading"]) {
  await getDb()!
    .update(maintenanceRiskEvents)
    .set({ status: "resolved", resolvedAt: new Date() })
    .where(
      and(
        eq(maintenanceRiskEvents.organizationId, organizationId),
        eq(maintenanceRiskEvents.sourceType, "utility_account"),
        eq(maintenanceRiskEvents.sourceId, accountId),
        inArray(maintenanceRiskEvents.status, ["open", "acknowledged"]),
        inArray(maintenanceRiskEvents.riskType, types.filter((t) => t !== keep)),
      ),
    );
}

// -----------------------------------------------------------------------------
// Readings
// -----------------------------------------------------------------------------

function parseReadingForm(form: FormData) {
  const raw = Object.fromEntries(form.entries());
  return {
    utilityAccountId: raw.utilityAccountId,
    readingType: raw.readingType || "manual_check",
    readingValue: raw.readingValue ? Number(raw.readingValue) : null,
    balanceMinor: raw.balanceMinor ? Number(raw.balanceMinor) : null,
    currency: raw.currency || null,
    // The field has no time zone in it: the team writes Bali time.
    readingAt: raw.readingAt ? (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(String(raw.readingAt)) ? `${raw.readingAt}:00+08:00` : raw.readingAt) : null,
    source: raw.source || "manual",
    notes: raw.notes || null,
  };
}

export async function recordUtilityReadingAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { readingId?: string; riskLevel?: string }> {
  await requirePermission("utilities.write");
  const parsed = recordUtilityReadingSchema.safeParse(parseReadingForm(formData));
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  if (parsed.data.readingValue == null && parsed.data.balanceMinor == null && parsed.data.readingType !== "manual_check") return { ok: false, error: "Write what the meter shows." };
  if (parsed.data.readingAt && Date.parse(parsed.data.readingAt) > Date.now() + 3_600_000) return { ok: false, error: "This time has not come yet." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // TENANCY: scope the account load to the caller's org so a foreign account id
  // reads as not-found — prevents writing a reading/risk-event into another
  // tenant's account and reading back its thresholds/villa.
  const organizationId = await requireOrgId();

  const [account] = await db
    .select()
    .from(utilityAccounts)
    .where(
      and(
        eq(utilityAccounts.id, parsed.data.utilityAccountId),
        eq(utilityAccounts.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!account) return { ok: false, error: "Account not found." };

  const [reading] = await db
    .insert(utilityReadings)
    .values({
      organizationId: account.organizationId,
      utilityAccountId: parsed.data.utilityAccountId,
      villaId: account.villaId,
      readingType: parsed.data.readingType,
      readingValue:
        parsed.data.readingValue != null
          ? String(parsed.data.readingValue)
          : null,
      balanceMinor: parsed.data.balanceMinor ?? null,
      currency: parsed.data.currency ?? account.currency,
      readingAt: parsed.data.readingAt
        ? new Date(parsed.data.readingAt)
        : new Date(),
      source: parsed.data.source,
      recordedBy: me?.id ?? null,
      notes: parsed.data.notes ?? null,
    })
    .returning({ id: utilityReadings.id });

  // Threshold check — open a risk event when balance drops low/critical.
  const level = classifyUtilityBalance(parsed.data.balanceMinor ?? null, {
    lowBalanceThresholdMinor: account.lowBalanceThresholdMinor,
    criticalBalanceThresholdMinor: account.criticalBalanceThresholdMinor,
  });
  // Only the newest reading says how things are now; an older one written down later changes nothing.
  const [newest] = await db.select({ id: utilityReadings.id }).from(utilityReadings).where(eq(utilityReadings.utilityAccountId, account.id)).orderBy(desc(utilityReadings.readingAt), desc(utilityReadings.createdAt)).limit(1);
  const current = newest?.id === reading!.id;
  const riskType = current ? balanceLevelToRiskType(level) : null;
  if (current) await closeRisks(organizationId, account.id, riskType, parsed.data.balanceMinor == null ? ["no_recent_reading"] : undefined);
  if (riskType) {
    const severity = levelToSeverity(level);
    const balanceLabel = formatMoneyMinor(parsed.data.balanceMinor ?? 0, account.currency);
    await db
      .insert(maintenanceRiskEvents)
      .values({
        organizationId: account.organizationId,
        villaId: account.villaId,
        projectId: account.projectId,
        riskType,
        severity,
        title:
          level === "critical"
            ? `${kindName(account.utilityType)}: almost empty`
            : `${kindName(account.utilityType)}: running low`,
        description: `${balanceLabel} left.`,
        sourceType: "utility_account",
        sourceId: account.id,
        status: "open",
      })
      // Idempotent — partial unique index keeps one OPEN row per source.
      .onConflictDoNothing();
  }

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "utilities.reading.record",
    entityType: "utility_reading",
    entityId: reading!.id,
    after: {
      utilityAccountId: parsed.data.utilityAccountId,
      readingType: parsed.data.readingType,
      riskLevel: level,
    },
  });

  seen();
  return { ok: true, readingId: reading!.id, riskLevel: level };
}

// -----------------------------------------------------------------------------
// Payment reminders
// -----------------------------------------------------------------------------

export async function createUtilityPaymentReminderAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { reminderId?: string }> {
  await requirePermission("utilities.write");
  const raw = Object.fromEntries(formData.entries());
  const parsed = createPaymentReminderSchema.safeParse({
    utilityAccountId: raw.utilityAccountId,
    dueDate: raw.dueDate,
    amountMinor: raw.amountMinor ? Number(raw.amountMinor) : null,
    currency: raw.currency || "IDR",
    notes: raw.notes || null,
  });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // TENANCY: scope the account load to the caller's org so a payment reminder
  // cannot be minted against another tenant's account.
  const organizationId = await requireOrgId();

  const [account] = await db
    .select({
      villaId: utilityAccounts.villaId,
      organizationId: utilityAccounts.organizationId,
    })
    .from(utilityAccounts)
    .where(
      and(
        eq(utilityAccounts.id, parsed.data.utilityAccountId),
        eq(utilityAccounts.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!account) return { ok: false, error: "Account not found." };

  const [row] = await db
    .insert(utilityPaymentReminders)
    .values({
      organizationId: account.organizationId,
      utilityAccountId: parsed.data.utilityAccountId,
      villaId: account.villaId,
      dueDate: parsed.data.dueDate,
      amountMinor: parsed.data.amountMinor ?? null,
      currency: parsed.data.currency,
      notes: parsed.data.notes ?? null,
      status: "open",
    })
    .returning({ id: utilityPaymentReminders.id });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "utilities.payment_reminder.create",
    entityType: "utility_payment_reminder",
    entityId: row!.id,
    after: {
      utilityAccountId: parsed.data.utilityAccountId,
      dueDate: parsed.data.dueDate,
    },
  });

  seen();
  return { ok: true, reminderId: row!.id };
}

export async function markUtilityPaymentPaidAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult & { expenseLineId?: string | null; locked?: boolean }> {
  await requirePermission("utilities.pay");
  const parsed = markPaymentPaidSchema.safeParse({
    id: formData.get("id"),
    paymentDate: formData.get("paymentDate") || undefined,
    amountMinor: formData.get("amountMinor") || undefined,
    notes: formData.get("notes") || null,
  });
  if (!parsed.success) return { ok: false, error: "Check the day and the sum." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  // TENANCY: marking paid can mint an expense_line on the account's villa/
  // project. utility_payment_reminders.organization_id is NOT NULL — scope the
  // load so a foreign reminder id reads as not-found (the account is then
  // necessarily in-org via the reminder's FK).
  const organizationId = await requireOrgId();

  const [reminder] = await db
    .select()
    .from(utilityPaymentReminders)
    .where(
      and(
        eq(utilityPaymentReminders.id, parsed.data.id),
        eq(utilityPaymentReminders.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!reminder) return { ok: false, error: "Reminder not found." };
  if (reminder.status === "paid") return { ok: false, error: "This bill is paid already." };
  if (reminder.status === "cancelled") return { ok: false, error: "This bill was cancelled." };

  const paidOn = parsed.data.paymentDate ?? baliDate();
  const amountMinor = parsed.data.amountMinor ?? reminder.amountMinor;
  const [account] = await db
    .select()
    .from(utilityAccounts)
    .where(and(eq(utilityAccounts.id, reminder.utilityAccountId), eq(utilityAccounts.organizationId, organizationId)))
    .limit(1);

  const bearer = account ? billBearer(account, (await officeInCharge(organizationId)).has(`${account.projectId}:${account.utilityType}`)) : "company";

  // First the bill is taken, then the expense is written, together: two quick
  // presses must not leave two expenses.
  const pay = (withExpense: boolean) =>
    db.transaction(async (tx) => {
      const [taken] = await tx
        .update(utilityPaymentReminders)
        .set({ status: "paid", paidAt: new Date(), paidBy: me?.id ?? null, amountMinor, notes: parsed.data.notes ?? reminder.notes, updatedAt: new Date() })
        .where(and(eq(utilityPaymentReminders.id, reminder.id), ne(utilityPaymentReminders.status, "paid")))
        .returning({ id: utilityPaymentReminders.id });
      if (!taken) return "taken" as const;
      if (!withExpense || !account || !amountMinor) return null;
      const [line] = await tx
        .insert(expenseLines)
        .values({
          villaId: account.villaId,
          projectId: account.projectId,
          bookingId: null,
          expenseType: expenseTypeOf(account.utilityType),
          description: [kindName(account.utilityType), account.providerName, account.accountNumber].filter(Boolean).join(", "),
          amountMinor: BigInt(amountMinor),
          currency: reminder.currency,
          expenseDate: paidOn,
          ...bearerColumns(bearer),
          status: "posted",
          createdBy: me?.id ?? null,
        })
        .returning({ id: expenseLines.id });
      await tx.update(utilityPaymentReminders).set({ linkedExpenseLineId: line!.id }).where(eq(utilityPaymentReminders.id, reminder.id));
      return line!.id;
    });

  let locked = false;
  let result: string | null;
  try {
    result = await pay(true);
  } catch (e) {
    // The month is closed for owners: the bill is still paid, only the expense is left out.
    const text = [e, (e as { cause?: unknown }).cause].map((x) => (x instanceof Error ? x.message : "")).join(" ");
    if (!/period locked/i.test(text)) return { ok: false, error: "The payment was not saved. Try again." };
    locked = true;
    result = await pay(false);
  }
  if (result === "taken") return { ok: false, error: "This bill is paid already." };
  const expenseLineId = result;

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "utilities.payment.paid",
    entityType: "utility_payment_reminder",
    entityId: reminder.id,
    after: { expenseLineId, amountMinor, paidOn, locked },
  });

  seen();
  return {
    ok: true,
    expenseLineId,
    locked,
  };
}

/** A bill that will not be paid: entered by mistake, or somebody else pays it. */
export async function cancelUtilityBillAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await requirePermission("utilities.write");
  const id = String(formData.get("id") ?? "");
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const me = await getCurrentAppUser();
  const organizationId = await requireOrgId();
  const [row] = await db
    .update(utilityPaymentReminders)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(utilityPaymentReminders.id, id), eq(utilityPaymentReminders.organizationId, organizationId), inArray(utilityPaymentReminders.status, ["open", "overdue"])))
    .returning({ id: utilityPaymentReminders.id });
  if (!row) return { ok: false, error: "This bill is closed already." };
  await recordAuditEvent({ actorUserId: me?.id ?? null, action: "utilities.payment_reminder.cancel", entityType: "utility_payment_reminder", entityId: id });
  seen();
  return { ok: true };
}
