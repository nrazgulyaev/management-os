"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  staff,
  staffAssignments,
  orgPayrollSettings,
} from "@/lib/db/schema/payroll";
import { villas, projects } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import {
  createStaffSchema,
  updateStaffSchema,
  setStaffActiveSchema,
  orgPayrollSettingsSchema,
} from "./schema";
import { complexesInOrg, setPersonCharges } from "@/features/service-charge/people";
import { bearerOf, payerProblem } from "./payer-pure";
import type { ActionResult } from "@/features/projects/actions";

const nullable = (v: string | undefined) => (v && v !== "" ? v : null);

// Payroll posts finance expense lines, so it is gated by the same money
// permission the manual expense form uses (finance.write). This keeps the
// role grants honest — no invented permission with no backing role.
async function ensurePayrollWrite() {
  await requirePermission("finance.write");
}

/**
 * Validate that an optional villa/project target actually belongs to the
 * caller's org. villas have no org column — they inherit it via their project
 * — so we resolve the villa's project and check that project's org. Returns an
 * error message string on a cross-org/missing target, or null when clean.
 */
async function assertTargetInOrg(
  db: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  scope: string,
  villaId: string | null,
  projectId: string | null,
): Promise<string | null> {
  if (scope === "villa") {
    if (!villaId) return "Choose a villa for villa-scoped staff.";
    const [row] = await db
      .select({ orgId: projects.organizationId })
      .from(villas)
      .innerJoin(projects, eq(projects.id, villas.projectId))
      .where(eq(villas.id, villaId))
      .limit(1);
    if (!row || row.orgId !== organizationId) return "Villa not found.";
  }
  if (scope === "project_pool") {
    if (!projectId) return "Choose a project for project-pool staff.";
    const [row] = await db
      .select({ orgId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!row || row.orgId !== organizationId) return "Project not found.";
  }
  return null;
}

/** A single multi-target assignment row resolved + validated against the org. */
interface ResolvedAssignment {
  villaId: string | null;
  projectId: string | null;
  weight: number;
}

/**
 * Validate every submitted assignment target belongs to the caller's org
 * (cross-org villa/project = rejected, closing the IDOR). Returns the resolved
 * rows or an error message string. Each row targets exactly one villa OR one
 * project (already enforced by the zod refine).
 */
async function resolveAssignments(
  db: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  raw: { villaId?: string | null; projectId?: string | null; weight: number }[],
): Promise<{ rows: ResolvedAssignment[] } | { error: string }> {
  const rows: ResolvedAssignment[] = [];
  for (const a of raw) {
    const villaId = a.villaId ?? null;
    const projectId = a.projectId ?? null;
    if (villaId) {
      const [row] = await db
        .select({ orgId: projects.organizationId })
        .from(villas)
        .innerJoin(projects, eq(projects.id, villas.projectId))
        .where(eq(villas.id, villaId))
        .limit(1);
      if (!row || row.orgId !== organizationId) return { error: "An assigned villa was not found." };
    } else if (projectId) {
      const [row] = await db
        .select({ orgId: projects.organizationId })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (!row || row.orgId !== organizationId) return { error: "An assigned project was not found." };
    } else {
      return { error: "An assignment is missing its target." };
    }
    rows.push({ villaId, projectId, weight: a.weight });
  }
  return { rows };
}

/**
 * Replace a staff member's active assignments with the submitted set, inside a
 * transaction. Deactivates existing rows (org-scoped) and inserts the new ones.
 * We soft-deactivate rather than hard-delete so already-posted history that
 * references nothing here stays clean; the unique-per-target semantics are not
 * required by the run logic. Every write ANDs organization_id.
 */
async function replaceAssignments(
  tx: NonNullable<ReturnType<typeof getDb>>,
  organizationId: string,
  staffId: string,
  resolved: ResolvedAssignment[],
): Promise<void> {
  await tx
    .delete(staffAssignments)
    .where(
      and(
        eq(staffAssignments.staffId, staffId),
        eq(staffAssignments.organizationId, organizationId),
      ),
    );
  if (resolved.length === 0) return;
  await tx.insert(staffAssignments).values(
    resolved.map((a) => ({
      organizationId,
      staffId,
      villaId: a.villaId,
      projectId: a.projectId,
      weight: a.weight.toString(),
      active: true,
    })),
  );
}

/** Money guard: the rate required by the chosen comp_mode must be > 0. */
function rateError(d: {
  compMode: string;
  monthlyRateMinor: bigint;
  perVillaRateMinor?: bigint;
}): string | null {
  if (d.compMode === "salaried" && d.monthlyRateMinor <= 0n) {
    return "Enter a monthly rate for salaried staff.";
  }
  if (d.compMode === "per_villa_fixed" && (!d.perVillaRateMinor || d.perVillaRateMinor <= 0n)) {
    return "Enter a per-villa rate for per-villa-fixed staff.";
  }
  return null;
}

// -----------------------------------------------------------------------------
// Staff CRUD
// -----------------------------------------------------------------------------
export async function createStaffAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensurePayrollWrite();
  const parsed = createStaffSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const d = parsed.data;
  const rateErr = rateError(d);
  if (rateErr) return { ok: false, error: rateErr };
  const payErr = payerProblem(d.payer, d.compMode, d.charges);
  if (payErr) return { ok: false, error: payErr };
  const charges = d.payer === "service_charge" ? d.charges : [];
  if (!(await complexesInOrg(db, organizationId, charges))) return { ok: false, error: "This complex was not found." };
  const villaId = nullable(d.villaId);
  const projectId = nullable(d.projectId);
  // Fallback single-target only matters when there are no multi-target rows.
  if (d.assignments.length === 0) {
    const targetErr = await assertTargetInOrg(db, organizationId, d.allocationScope, villaId, projectId);
    if (targetErr) return { ok: false, error: targetErr };
  }
  const resolved = await resolveAssignments(db, organizationId, d.assignments);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const me = await getCurrentAppUser();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(staff)
      .values({
        organizationId,
        fullName: d.fullName,
        roleLabel: d.roleLabel,
        compMode: d.compMode,
        costBearer: bearerOf(d.payer),
        monthlyRateMinor: d.monthlyRateMinor,
        perVillaRateMinor: d.compMode === "per_villa_fixed" ? d.perVillaRateMinor ?? null : null,
        currency: d.currency,
        allocationScope: d.allocationScope,
        // Only keep the fallback target relevant to the chosen scope.
        villaId: d.allocationScope === "villa" ? villaId : null,
        projectId: d.allocationScope === "project_pool" ? projectId : null,
        // Effective-dating + statutory opt-in (migration 0172).
        hiredOn: d.hiredOn ?? null,
        endedOn: d.endedOn ?? null,
        rateEffectiveFrom: d.rateEffectiveFrom ?? null,
        statutoryEnabled: d.compMode !== "per_service" && d.statutoryEnabled,
        ptkpStatus: d.ptkpStatus ?? null,
        noNpwp: d.noNpwp,
        bpjsHealth: d.bpjsHealth,
        bpjsWork: d.bpjsWork,
        bpjsPension: d.bpjsPension,
        thrHoliday: d.thrHoliday ?? null,
        notes: nullable(d.notes),
        createdBy: me?.id ?? null,
      })
      .returning({ id: staff.id });
    await replaceAssignments(tx, organizationId, row.id, resolved.rows);
    await setPersonCharges(tx, organizationId, me?.id ?? null, { id: row.id, role: d.roleLabel }, charges);
    await recordAuditEvent(
      {
        actorUserId: me?.id ?? null,
        action: "payroll.staff.create",
        entityType: "staff",
        entityId: row.id,
        after: {
          ...d,
          monthlyRateMinor: d.monthlyRateMinor.toString(),
          perVillaRateMinor: d.perVillaRateMinor?.toString() ?? null,
          assignmentCount: resolved.rows.length,
        },
      },
      { tx },
    );
  });
  revalidatePath("/dashboard/payroll");
  revalidatePath("/dashboard/finance/service-charge", "layout");
  redirect("/dashboard/payroll");
}

export async function updateStaffAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensurePayrollWrite();
  const parsed = updateStaffSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return { ok: false, error: "Please review the form.", fieldErrors: parsed.error.flatten().fieldErrors };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const d = parsed.data;
  // Org-scoped existence check kills the cross-tenant IDOR.
  const [before] = await db
    .select()
    .from(staff)
    .where(and(eq(staff.id, d.id), eq(staff.organizationId, organizationId)))
    .limit(1);
  if (!before) return { ok: false, error: "Staff member not found." };
  const rateErr = rateError(d);
  if (rateErr) return { ok: false, error: rateErr };
  const payErr = payerProblem(d.payer, d.compMode, d.charges);
  if (payErr) return { ok: false, error: payErr };
  const charges = d.payer === "service_charge" ? d.charges : [];
  if (!(await complexesInOrg(db, organizationId, charges))) return { ok: false, error: "This complex was not found." };
  const villaId = nullable(d.villaId);
  const projectId = nullable(d.projectId);
  if (d.assignments.length === 0) {
    const targetErr = await assertTargetInOrg(db, organizationId, d.allocationScope, villaId, projectId);
    if (targetErr) return { ok: false, error: targetErr };
  }
  const resolved = await resolveAssignments(db, organizationId, d.assignments);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const me = await getCurrentAppUser();
  await db.transaction(async (tx) => {
    await tx
      .update(staff)
      .set({
        fullName: d.fullName,
        roleLabel: d.roleLabel,
        compMode: d.compMode,
        costBearer: bearerOf(d.payer),
        monthlyRateMinor: d.monthlyRateMinor,
        perVillaRateMinor: d.compMode === "per_villa_fixed" ? d.perVillaRateMinor ?? null : null,
        currency: d.currency,
        allocationScope: d.allocationScope,
        villaId: d.allocationScope === "villa" ? villaId : null,
        projectId: d.allocationScope === "project_pool" ? projectId : null,
        hiredOn: d.hiredOn ?? null,
        endedOn: d.endedOn ?? null,
        rateEffectiveFrom: d.rateEffectiveFrom ?? null,
        statutoryEnabled: d.compMode !== "per_service" && d.statutoryEnabled,
        ptkpStatus: d.ptkpStatus ?? null,
        noNpwp: d.noNpwp,
        bpjsHealth: d.bpjsHealth,
        bpjsWork: d.bpjsWork,
        bpjsPension: d.bpjsPension,
        thrHoliday: d.thrHoliday ?? null,
        active: d.active,
        notes: nullable(d.notes),
        updatedAt: new Date(),
      })
      .where(and(eq(staff.id, d.id), eq(staff.organizationId, organizationId)));
    await replaceAssignments(tx, organizationId, d.id, resolved.rows);
    await setPersonCharges(tx, organizationId, me?.id ?? null, { id: d.id, role: d.roleLabel, oldRole: before.roleLabel }, charges);
    await recordAuditEvent(
      {
        actorUserId: me?.id ?? null,
        action: "payroll.staff.update",
        entityType: "staff",
        entityId: d.id,
        before: {
          ...before,
          monthlyRateMinor: before.monthlyRateMinor.toString(),
          perVillaRateMinor: before.perVillaRateMinor?.toString() ?? null,
        },
        after: {
          ...d,
          monthlyRateMinor: d.monthlyRateMinor.toString(),
          perVillaRateMinor: d.perVillaRateMinor?.toString() ?? null,
          assignmentCount: resolved.rows.length,
        },
      },
      { tx },
    );
  });
  revalidatePath("/dashboard/payroll");
  revalidatePath("/dashboard/finance/service-charge", "layout");
  redirect("/dashboard/payroll");
}

export async function setStaffActiveAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensurePayrollWrite();
  const parsed = setStaffActiveSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const [before] = await db
    .select({ active: staff.active })
    .from(staff)
    .where(and(eq(staff.id, parsed.data.id), eq(staff.organizationId, organizationId)))
    .limit(1);
  if (!before) return { ok: false, error: "Staff member not found." };
  await db
    .update(staff)
    .set({ active: parsed.data.active, updatedAt: new Date() })
    .where(and(eq(staff.id, parsed.data.id), eq(staff.organizationId, organizationId)));
  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: parsed.data.active ? "payroll.staff.activate" : "payroll.staff.deactivate",
    entityType: "staff",
    entityId: parsed.data.id,
    before: { active: before.active },
    after: { active: parsed.data.active },
  });
  revalidatePath("/dashboard/payroll");
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Org BPJS / PPh21 settings — editable defaults (one row per org, upserted).
// Gated by finance.write (same money permission); org-scoped; audited.
// -----------------------------------------------------------------------------
export async function updateOrgPayrollSettingsAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  await ensurePayrollWrite();
  const parsed = orgPayrollSettingsSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    return {
      ok: false,
      error: "Please review the statutory settings.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const organizationId = await requireOrgId();
  const me = await getCurrentAppUser();
  const d = parsed.data;

  // numeric columns take strings in drizzle-orm; bigint columns take bigint.
  const values = {
    statutoryEnabled: d.statutoryEnabled,
    jhtEmployerPct: String(d.jhtEmployerPct),
    jhtEmployeePct: String(d.jhtEmployeePct),
    jkkEmployerPct: String(d.jkkEmployerPct),
    jkmEmployerPct: String(d.jkmEmployerPct),
    jpEmployerPct: String(d.jpEmployerPct),
    jpEmployeePct: String(d.jpEmployeePct),
    jpCapMinor: d.jpCapMinor,
    kesehatanEmployerPct: String(d.kesehatanEmployerPct),
    kesehatanEmployeePct: String(d.kesehatanEmployeePct),
    kesehatanCapMinor: d.kesehatanCapMinor,
    kesehatanFloorMinor: d.kesehatanFloorMinor,
    pph21Enabled: d.pph21Enabled,
    noNpwpSurchargePct: String(d.noNpwpSurchargePct),
    currency: d.currency,
    updatedBy: me?.id ?? null,
  };

  await db
    .insert(orgPayrollSettings)
    .values({ organizationId, ...values })
    .onConflictDoUpdate({
      target: orgPayrollSettings.organizationId,
      set: { ...values, updatedAt: new Date() },
    });

  await recordAuditEvent({
    actorUserId: me?.id ?? null,
    action: "payroll.settings.update",
    entityType: "org_payroll_settings",
    entityId: organizationId,
    after: { ...values, jpCapMinor: d.jpCapMinor.toString(), kesehatanCapMinor: d.kesehatanCapMinor.toString() },
  });

  revalidatePath("/dashboard/payroll");
  revalidatePath("/dashboard/payroll/settings");
  return { ok: true };
}
