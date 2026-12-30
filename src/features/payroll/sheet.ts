import "server-only";

import { and, between, eq, gte, inArray, ne, or } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { payrollEdits, payrollPayslips, payrollRuns, staff, staffAssignments, type PayrollRun, type PtkpStatus, type Staff, type ThrHoliday } from "@/lib/db/schema/payroll";
import { monthName } from "@/features/finance/month-pure";
import { THR_AMOUNTS, readEdits, salarySlip, thrSlip, type Member, type Slip, type Target } from "./month-pure";
import { computeMonthlyCostMinor, getOrgPayrollSettings, toStatutorySettings } from "./services";
import { THR_HOLIDAY_NAMES, addDays, nextHoliday, payBy, thrKey } from "./thr-pure";
import type { StatutorySettings } from "./statutory";

export interface Sheet {
  /** Names the edits: "2027-03" or "nyepi-2027". */
  key: string;
  kind: "salary" | "thr";
  holiday: ThrHoliday | null;
  label: string;
  /** First day of the month the cost and the tax belong to. */
  periodMonth: string;
  expenseDate: string;
  slips: Slip[];
  /** People on the payroll who get nothing here, and why. */
  left: { id: string; name: string; why: string }[];
  settings: StatutorySettings;
  run: PayrollRun | null;
}

export const sheetTotal = (slips: Slip[], currency: string) => slips.filter((s) => s.member.currency === currency).reduce((a, s) => a + s.costMinor, 0n);

/** The state of the page when it was opened: posting is refused when any amount has moved since. */
export const sheetStamp = (slips: Slip[]) =>
  slips
    .map((s) => `${s.member.id.slice(0, 8)}:${s.costMinor}:${s.netMinor}`)
    .sort()
    .join("|");

function toMember(s: Staff, assigned: { villaId: string | null; projectId: string | null; weight: number }[]): Member {
  const all = assigned.map((a): Target => ({ ...a, scope: a.villaId ? "villa" : "project_pool" }));
  const own: Target = {
    villaId: s.allocationScope === "villa" ? s.villaId : null,
    projectId: s.allocationScope === "project_pool" ? s.projectId : null,
    scope: s.allocationScope === "villa" ? "villa" : s.allocationScope === "project_pool" ? "project_pool" : "company",
    weight: 1,
  };
  return {
    id: s.id,
    name: s.fullName,
    role: s.roleLabel,
    compMode: s.compMode,
    costBearer: s.costBearer,
    currency: s.currency,
    monthMinor: computeMonthlyCostMinor(s, all.reduce((sum, t) => sum + t.weight, 0)),
    hiredOn: s.hiredOn,
    endedOn: s.endedOn,
    statutoryEnabled: s.statutoryEnabled,
    bpjsHealth: s.bpjsHealth,
    bpjsWork: s.bpjsWork,
    bpjsPension: s.bpjsPension,
    ptkpStatus: s.ptkpStatus as PtkpStatus | null,
    noNpwp: s.noNpwp,
    // A salary goes whole to the first place; pay per villa is split between all of them.
    targets: s.compMode === "per_villa_fixed" ? all : [all[0] ?? own],
  };
}

async function people(organizationId: string, leftSince?: string): Promise<{ row: Staff; member: Member }[]> {
  const db = requireDb();
  const [rows, assigned] = await Promise.all([
    db
      .select()
      .from(staff)
      .where(and(eq(staff.organizationId, organizationId), leftSince ? or(eq(staff.active, true), gte(staff.endedOn, leftSince)) : eq(staff.active, true)))
      .orderBy(staff.fullName),
    db
      .select()
      .from(staffAssignments)
      .where(and(eq(staffAssignments.organizationId, organizationId), eq(staffAssignments.active, true)))
      .orderBy(staffAssignments.createdAt, staffAssignments.id),
  ]);
  return rows.map((row) => ({
    row,
    member: toMember(row, assigned.filter((a) => a.staffId === row.id).map((a) => ({ villaId: a.villaId, projectId: a.projectId, weight: Number(a.weight) }))),
  }));
}

async function editsFor(organizationId: string, keys: string[]) {
  const rows = await requireDb()
    .select()
    .from(payrollEdits)
    .where(and(eq(payrollEdits.organizationId, organizationId), inArray(payrollEdits.periodKey, keys)));
  return new Map(rows.map((r) => [`${r.periodKey}:${r.staffId}`, r]));
}

const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

const nothing = (m: Member): string | null =>
  m.compMode === "per_service" ? "paid per job" : m.compMode === "per_villa_fixed" && m.targets.length === 0 ? "no villas chosen" : m.monthMinor <= 0n ? "no pay entered" : null;

/** Everyone's pay for a month ("2027-03") as it would be posted now. */
export async function salarySheet(organizationId: string, month: string): Promise<Sheet> {
  const db = requireDb();
  const periodMonth = `${month}-01`;
  const [everyone, edits, row, runs] = await Promise.all([
    people(organizationId),
    editsFor(organizationId, [month]),
    getOrgPayrollSettings(),
    db.select().from(payrollRuns).where(and(eq(payrollRuns.organizationId, organizationId), eq(payrollRuns.periodMonth, periodMonth), ne(payrollRuns.status, "voided"))),
  ]);
  const settings = toStatutorySettings(row);
  const thrRuns = runs.filter((r) => r.kind === "thr").map((r) => r.id);
  const thr = thrRuns.length
    ? await db.select().from(payrollPayslips).where(and(eq(payrollPayslips.organizationId, organizationId), inArray(payrollPayslips.payrollRunId, thrRuns)))
    : [];
  const slips: Slip[] = [];
  const left: Sheet["left"] = [];
  for (const { member } of everyone) {
    const why = nothing(member);
    if (why) {
      left.push({ id: member.id, name: member.name, why });
      continue;
    }
    const mine = thr.filter((t) => t.staffId === member.id);
    const paid = { grossMinor: mine.reduce((a, t) => a + t.grossMinor, 0n), pph21Minor: mine.reduce((a, t) => a + t.pph21Minor, 0n) };
    const edit = edits.get(`${month}:${member.id}`);
    const slip = salarySlip(member, periodMonth, settings, readEdits(edit?.amounts), edit?.note ?? null, paid);
    if (slip) slips.push(slip);
    else left.push({ id: member.id, name: member.name, why: "did not work this month" });
  }
  return { key: month, kind: "salary", holiday: null, label: monthName(month), periodMonth, expenseDate: lastDay(month), slips, left, settings, run: runs.find((r) => r.kind === "salary") ?? null };
}

export interface ThrSheet extends Sheet {
  kind: "thr";
  holiday: ThrHoliday;
  date: string;
  payBy: string;
}

/** THR for the next date of a holiday; `date` is null when nobody has entered it yet. */
export async function thrSheet(organizationId: string, holiday: ThrHoliday, today: string): Promise<ThrSheet | { holiday: ThrHoliday; year: number; date: null }> {
  const db = requireDb();
  const row = await getOrgPayrollSettings();
  const next = nextHoliday(holiday, today, row?.thrDates);
  if (!next.date) return { holiday, year: next.year, date: null };
  const date = next.date;
  const due = payBy(date);
  const month = due.slice(0, 7);
  const key = thrKey(holiday, next.year);
  const [everyone, edits, runs] = await Promise.all([
    people(organizationId, addDays(date, -30)),
    editsFor(organizationId, [key, month]),
    // The date can be corrected later, so the run is looked for around it.
    db
      .select()
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.organizationId, organizationId),
          eq(payrollRuns.kind, "thr"),
          eq(payrollRuns.holiday, holiday),
          ne(payrollRuns.status, "voided"),
          between(payrollRuns.periodMonth, addDays(due, -200), addDays(due, 200)),
        ),
      ),
  ]);
  const settings = toStatutorySettings(row);
  const slips: Slip[] = [];
  const left: Sheet["left"] = [];
  for (const { row: s, member } of everyone) {
    if (s.thrHoliday !== holiday) continue;
    if (member.endedOn && member.endedOn < addDays(date, -30)) continue;
    const why = nothing(member);
    if (why) {
      left.push({ id: member.id, name: member.name, why });
      continue;
    }
    const pay = edits.get(`${month}:${member.id}`);
    const edit = edits.get(`${key}:${member.id}`);
    slips.push(thrSlip(member, date, settings, readEdits(edit?.amounts, THR_AMOUNTS), edit?.note ?? null, salarySlip(member, `${month}-01`, settings, readEdits(pay?.amounts))));
  }
  return { key, kind: "thr", holiday, date, payBy: due, label: `THR, ${THR_HOLIDAY_NAMES[holiday]} ${next.year}`, periodMonth: `${month}-01`, expenseDate: due, slips, left, settings, run: runs[0] ?? null };
}
