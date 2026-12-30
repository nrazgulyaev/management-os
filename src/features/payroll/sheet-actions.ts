"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";
import { expenseLines } from "@/lib/db/schema/finance";
import { PTKP_STATUSES, orgPayrollSettings, payrollEdits, payrollPayslips, payrollRuns, staff, type PtkpStatus } from "@/lib/db/schema/payroll";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { findLockingPeriod } from "@/features/finance/validation";
import type { ActionResult } from "@/features/projects/actions";
import { baliDate } from "@/lib/stay-dates";
import { AMOUNTS, THR_AMOUNTS, readAmount, splitCost } from "./month-pure";
import { sheetRefSchema, type SheetRef } from "./schema";
import { salarySheet, sheetStamp, thrSheet, type Sheet } from "./sheet";
import { isHoliday, thrKey } from "./thr-pure";

const no = (error: string): ActionResult => ({ ok: false, error });

async function actor() {
  await requirePermission("finance.write");
  const [organizationId, me] = await Promise.all([requireOrgId(), getCurrentAppUser()]);
  return { organizationId, by: me?.id ?? null };
}

const refOf = (f: FormData) => sheetRefSchema.safeParse({ kind: f.get("kind"), month: f.get("month") ?? undefined, holiday: f.get("holiday") ?? undefined });

async function open(organizationId: string, ref: SheetRef): Promise<Sheet | null> {
  if (ref.kind === "salary") return salarySheet(organizationId, ref.month);
  const sheet = await thrSheet(organizationId, ref.holiday, baliDate());
  return sheet.date === null ? null : (sheet as Sheet);
}

/** Saves amounts typed over the calculated ones for one person. An empty field goes back to the calculation. */
export async function savePayEditsAction(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { organizationId, by } = await actor();
  const ref = refOf(f);
  if (!ref.success) return no("This month could not be read. Open the page again.");
  const sheet = await open(organizationId, ref.data);
  const slip = sheet?.slips.find((s) => s.member.id === f.get("staffId"));
  if (!sheet || !slip) return no("This person is not in the list any more. Open the page again.");
  if (sheet.run) return no("This is already posted. Open it for changes first.");

  const amounts: Record<string, string> = {};
  if (f.get("reset") !== "1") {
    for (const key of sheet.kind === "thr" ? THR_AMOUNTS : AMOUNTS) {
      const text = String(f.get(key) ?? "").trim();
      if (!text) continue;
      const minor = readAmount(text);
      if (minor === null) return no(`“${text}” is not an amount. Type it like 4,900,000.`);
      amounts[key] = minor.toString();
    }
  }
  const note = f.get("reset") === "1" ? null : String(f.get("note") ?? "").trim().slice(0, 300) || null;
  const db = requireDb();
  const mine = and(eq(payrollEdits.organizationId, organizationId), eq(payrollEdits.staffId, slip.member.id), eq(payrollEdits.periodKey, sheet.key));
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(payrollEdits).where(mine);
    if (Object.keys(amounts).length === 0 && !note) await tx.delete(payrollEdits).where(mine);
    else
      await tx
        .insert(payrollEdits)
        .values({ organizationId, staffId: slip.member.id, periodKey: sheet.key, amounts, note, updatedBy: by })
        .onConflictDoUpdate({ target: [payrollEdits.organizationId, payrollEdits.staffId, payrollEdits.periodKey], set: { amounts, note, updatedBy: by, updatedAt: new Date() } });
    await recordAuditEvent(
      {
        organizationId, actorUserId: by, action: "payroll.edit", entityType: "staff", entityId: slip.member.id,
        before: { period: sheet.key, amounts: before?.amounts ?? {}, note: before?.note ?? null },
        after: { period: sheet.key, amounts, note },
      },
      { tx },
    );
  });
  revalidatePath("/dashboard/payroll", "layout");
  return { ok: true };
}

/** Posts a month or a THR to Expenses, exactly as the page showed it. */
export async function postSheetAction(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { organizationId, by } = await actor();
  const ref = refOf(f);
  if (!ref.success) return no("Pick a month.");
  const sheet = await open(organizationId, ref.data);
  if (!sheet) return no("Enter the holiday's date first.");
  if (sheet.run) return no(`${sheet.label} is already posted.`);
  if (f.get("stamp") !== sheetStamp(sheet.slips)) return no("Amounts have changed since you opened this page. Open it again and check them.");

  const db = requireDb();
  const lock = await findLockingPeriod(db, sheet.expenseDate, organizationId);
  if (lock) return no(`Period “${lock.label}” is ${lock.status}, nothing can be posted into it.`);
  const slips = sheet.slips.filter((s) => s.costMinor > 0n);
  if (slips.length === 0) return no("There is nothing to pay here.");
  if (slips.some((s) => s.netMinor < 0n)) return no("Someone's deductions are larger than their pay. Correct the amounts first.");

  const lines = slips.flatMap((s) =>
    splitCost(s.costMinor, s.member.targets)
      .filter((p) => p.amountMinor > 0n)
      .map(({ target, amountMinor }) => ({
        villaId: target.villaId,
        projectId: target.projectId,
        allocationScope: target.scope,
        expenseType: "staff_allocation",
        description: `${sheet.kind === "thr" ? "THR" : "Payroll"} · ${s.member.name} · ${s.member.role} · ${sheet.label.replace(/^THR, /, "")}`,
        amountMinor,
        currency: s.member.currency,
        expenseDate: sheet.expenseDate,
        costBearer: s.member.costBearer,
        // Owners see what they pay for; the company's own cost stays off their statements.
        ownerChargeable: s.member.costBearer !== "management",
        status: "posted",
        staffId: s.member.id,
        createdBy: by,
      })),
  );
  const currency = slips[0]!.member.currency;
  let runId = "";
  try {
    await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(payrollRuns)
        .values({
          organizationId, periodMonth: sheet.periodMonth, kind: sheet.kind, holiday: sheet.holiday, label: sheet.label, currency,
          totalMinor: lines.filter((l) => l.currency === currency).reduce((a, l) => a + l.amountMinor, 0n),
          staffCount: slips.length, expenseCount: lines.length, status: "posted", postedBy: by,
        })
        .returning({ id: payrollRuns.id });
      runId = run!.id;
      await tx.insert(expenseLines).values(lines.map((l) => ({ ...l, payrollRunId: runId })));
      await tx.insert(payrollPayslips).values(
        slips.map((s) => ({
          organizationId, payrollRunId: runId, staffId: s.member.id, currency: s.member.currency,
          grossMinor: s.amounts.gross, prorationNumerator: s.part, prorationDenominator: s.of,
          employerJhtMinor: s.amounts.employerJht, employerJkkMinor: s.amounts.employerJkk, employerJkmMinor: s.amounts.employerJkm,
          employerJpMinor: s.amounts.employerJp, employerKesehatanMinor: s.amounts.employerKesehatan, employerContribMinor: s.employerMinor,
          employeeJhtMinor: s.amounts.employeeJht, employeeJpMinor: s.amounts.employeeJp, employeeKesehatanMinor: s.amounts.employeeKesehatan,
          employeeBpjsMinor: s.employeeMinor, pph21Minor: s.amounts.pph21, terCategory: s.terCategory,
          netTakeHomeMinor: s.netMinor, totalEmployerCostMinor: s.costMinor, editedFields: s.edited, note: s.note,
        })),
      );
      await recordAuditEvent(
        {
          organizationId, actorUserId: by, action: "payroll.run.post", entityType: "payroll_run", entityId: runId,
          after: { period: sheet.key, label: sheet.label, people: slips.length, lines: lines.length, changedByHand: slips.filter((s) => s.edited.length > 0).length },
        },
        { tx },
      );
    });
  } catch (err) {
    return no(isUniqueViolation(err, "payroll_runs_org_period_unique") ? `${sheet.label} is already posted.` : dbErrorText(err));
  }
  revalidatePath("/dashboard/payroll", "layout");
  revalidatePath("/dashboard/finance", "layout");
  redirect(`/dashboard/payroll/runs/${runId}`);
}

/** Takes a posted month back: its lines leave Expenses, amounts typed by hand stay for the next posting. */
export async function reopenRunAction(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { organizationId, by } = await actor();
  const db = requireDb();
  const id = String(f.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return no("Not found.");
  const [run] = await db
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.id, id), eq(payrollRuns.organizationId, organizationId), eq(payrollRuns.status, "posted")));
  if (!run) return no("This month is already open.");
  const dates = await db.selectDistinct({ on: expenseLines.expenseDate }).from(expenseLines).where(eq(expenseLines.payrollRunId, id));
  for (const d of dates) {
    const lock = await findLockingPeriod(db, d.on, organizationId);
    if (lock) return no(`Period “${lock.label}” is ${lock.status}. Its expenses cannot be changed.`);
  }
  await db.transaction(async (tx) => {
    const [mine] = await tx.update(payrollRuns).set({ status: "voided" }).where(and(eq(payrollRuns.id, id), eq(payrollRuns.organizationId, organizationId), eq(payrollRuns.status, "posted"))).returning({ id: payrollRuns.id });
    if (!mine) return;
    await tx.update(expenseLines).set({ status: "voided", updatedAt: new Date() }).where(and(eq(expenseLines.payrollRunId, id), eq(expenseLines.status, "posted")));
    await recordAuditEvent({ organizationId, actorUserId: by, action: "payroll.run.reopen", entityType: "payroll_run", entityId: id, before: { status: "posted" }, after: { status: "voided", label: run.label } }, { tx });
  });
  revalidatePath("/dashboard/payroll", "layout");
  revalidatePath("/dashboard/finance", "layout");
  redirect(run.kind === "thr" ? "/dashboard/payroll/thr" : `/dashboard/payroll/month/${run.periodMonth.slice(0, 7)}`);
}

/** BPJS, tax status, THR holiday and start date for the whole team in one save. */
export async function saveBenefitsAction(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { organizationId, by } = await actor();
  const db = requireDb();
  const ids = f.getAll("id").map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return no("There is nobody to save.");
  const rows = await db.select().from(staff).where(and(eq(staff.organizationId, organizationId), inArray(staff.id, ids)));
  let anyone = false;
  await db.transaction(async (tx) => {
    for (const s of rows) {
      const get = (name: string) => String(f.get(`${name}.${s.id}`) ?? "");
      const on = (name: string) => get(name) === "1";
      const ptkp = get("ptkp");
      const holiday = get("holiday");
      const hired = get("hired");
      const next = {
        bpjsHealth: on("health"),
        bpjsWork: on("work"),
        bpjsPension: on("pension"),
        ptkpStatus: PTKP_STATUSES.includes(ptkp as PtkpStatus) ? ptkp : null,
        thrHoliday: isHoliday(holiday) ? holiday : null,
        hiredOn: /^\d{4}-\d{2}-\d{2}$/.test(hired) ? hired : null,
      };
      const statutoryEnabled = next.bpjsHealth || next.bpjsWork || next.bpjsPension || next.ptkpStatus !== null;
      anyone ||= statutoryEnabled;
      const before = { bpjsHealth: s.bpjsHealth, bpjsWork: s.bpjsWork, bpjsPension: s.bpjsPension, ptkpStatus: s.ptkpStatus, thrHoliday: s.thrHoliday, hiredOn: s.hiredOn, statutoryEnabled: s.statutoryEnabled };
      const after = { ...next, statutoryEnabled };
      if (JSON.stringify(Object.entries(before).sort()) === JSON.stringify(Object.entries(after).sort())) continue;
      await tx.update(staff).set({ ...after, updatedAt: new Date() }).where(and(eq(staff.id, s.id), eq(staff.organizationId, organizationId)));
      await recordAuditEvent({ organizationId, actorUserId: by, action: "payroll.staff.benefits", entityType: "staff", entityId: s.id, before, after }, { tx });
    }
    // Choosing BPJS for someone means the company wants it counted: no second switch to find.
    if (anyone)
      await tx
        .insert(orgPayrollSettings)
        .values({ organizationId, statutoryEnabled: true, updatedBy: by })
        .onConflictDoUpdate({ target: orgPayrollSettings.organizationId, set: { statutoryEnabled: true, updatedBy: by, updatedAt: new Date() } });
  });
  revalidatePath("/dashboard/payroll", "layout");
  return { ok: true };
}

/** The date of a holiday, for years the system does not know or when the government moves it. */
export async function saveHolidayDateAction(_prev: ActionResult | null, f: FormData): Promise<ActionResult> {
  const { organizationId, by } = await actor();
  const holiday = f.get("holiday");
  const date = String(f.get("date") ?? "");
  if (!isHoliday(holiday) || !/^20\d{2}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return no("Pick the date of the holiday.");
  const one = JSON.stringify({ [thrKey(holiday, date.slice(0, 4))]: date });
  await requireDb()
    .insert(orgPayrollSettings)
    .values({ organizationId, thrDates: JSON.parse(one) as Record<string, string>, updatedBy: by })
    .onConflictDoUpdate({ target: orgPayrollSettings.organizationId, set: { thrDates: sql`${orgPayrollSettings.thrDates} || ${one}::jsonb`, updatedBy: by, updatedAt: new Date() } });
  await recordAuditEvent({ organizationId, actorUserId: by, action: "payroll.thr.date", entityType: "organization", entityId: organizationId, after: { holiday, date } });
  revalidatePath("/dashboard/payroll", "layout");
  return { ok: true };
}
