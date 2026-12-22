"use server";

import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { editableByOrg, visibleToOrg } from "@/lib/development/server/reference-scope";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { taxTypes, taxPeriodReports } from "@/lib/db/schema/tax";
import { devTransactions } from "@/lib/db/schema/dev-finance";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { taxDirectionKind } from "@/lib/development/server/tax/tax-kind";
import {
  generateTaxPeriodReportForOrg,
  type GeneratedTaxPeriodReport,
} from "@/lib/development/server/tax/tax-report-generator";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";
import { requireOrgStaff } from "@/features/auth/require-staff";

/**
 * Tax module actions. Tax types are operator-configurable (NOT
 * hardcoded). Period reports are aggregated by a cron job; operator
 * finalises manually, then files with DJP (Indonesia tax authority) —
 * the ID-TAX lifecycle added by migration 0164:
 *
 *   draft → finalized → submitted → FILED (filed_at + djp_reference)
 *
 * "Filed" is derived (filedAt IS NOT NULL); period close is gated on it
 * (see src/lib/development/server/tax/filing-gate.ts).
 */

const upsertTypeSchema = z.object({
  typeKey: z.string().min(1).max(100),
  displayName: z.string().min(1).max(200),
  ratePercentage: z.union([z.number(), z.string()]),
  isIncludedInAmount: z.boolean().optional(),
  payableBy: z.enum(["company", "supplier", "buyer", "investor", "split"]),
  reportingPeriod: z
    .enum(["monthly", "quarterly", "annual", "on_demand"])
    .default("monthly"),
  reportingAuthority: z.string().max(200).optional(),
  countryCode: z.string().length(2).optional(),
  regionCode: z.string().max(20).optional(),
  notes: z.string().max(2000).optional(),
  aiClassificationHint: z.string().max(2000).optional(),
});

export async function upsertTaxType(
  input: z.input<typeof upsertTypeSchema>,
): Promise<{ id: string }> {
  return userFacing(async () => {
  const parsed = upsertTypeSchema.parse(input);
  const ctx = await requireInternalUser();
  const db = requireDb();
  const organizationId = await requireOrgId();
  // DATA-1: type_key is UNIQUE across all orgs, and this upsert used to
  // overwrite whichever row held the key — any org's staff could change
  // the platform PPN rate for everyone. Refuse unless the existing row is
  // the caller's own (or a platform row and the caller is a super admin).
  const [existing] = await db
    .select({ id: taxTypes.id, organizationId: taxTypes.organizationId })
    .from(taxTypes)
    .where(eq(taxTypes.typeKey, parsed.typeKey))
    .limit(1);
  if (
    existing &&
    existing.organizationId !== organizationId &&
    !(existing.organizationId === null && ctx.isSuperAdmin)
  ) {
    throw new Error(`Tax type "${parsed.typeKey}" already exists and is not editable by your organization.`);
  }
  const [row] = await db
    .insert(taxTypes)
    .values({
      organizationId,
      typeKey: parsed.typeKey,
      displayName: parsed.displayName,
      ratePercentage: String(parsed.ratePercentage),
      isIncludedInAmount: parsed.isIncludedInAmount ?? false,
      payableBy: parsed.payableBy,
      reportingPeriod: parsed.reportingPeriod,
      reportingAuthority: parsed.reportingAuthority ?? null,
      countryCode: parsed.countryCode ?? "ID",
      regionCode: parsed.regionCode ?? null,
      notes: parsed.notes ?? null,
      aiClassificationHint: parsed.aiClassificationHint ?? null,
    })
    .onConflictDoUpdate({
      target: taxTypes.typeKey,
      set: {
        displayName: parsed.displayName,
        ratePercentage: String(parsed.ratePercentage),
        isIncludedInAmount: parsed.isIncludedInAmount ?? false,
        payableBy: parsed.payableBy,
        reportingPeriod: parsed.reportingPeriod,
        reportingAuthority: parsed.reportingAuthority ?? null,
        regionCode: parsed.regionCode ?? null,
        notes: parsed.notes ?? null,
        aiClassificationHint: parsed.aiClassificationHint ?? null,
        updatedAt: new Date(),
      },
    })
    .returning({ id: taxTypes.id });
  return { id: row.id };
});
}

/**
 * Stage 10.E.6 — soft-delete a tax type by flipping isActive to false.
 * Tax types are referenced by historical tax_classifications + reports;
 * never hard-delete.
 */
export async function archiveTaxType(input: { id: string }): Promise<void> {
  return userFacing(async () => {
  const ctx = await requireInternalUser();
  const db = requireDb();
  const organizationId = await requireOrgId();
  const archived = await db
    .update(taxTypes)
    .set({ isActive: false, updatedAt: new Date() })
    .where(
      and(
        eq(taxTypes.id, input.id),
        editableByOrg(taxTypes.organizationId, organizationId, ctx.isSuperAdmin),
      ),
    )
    .returning({ id: taxTypes.id });
  if (archived.length === 0) throw new Error("Tax type not found or not editable by your organization.");
});
}

const classifyTxnSchema = z.object({
  transactionId: z.string().uuid(),
  taxTypeId: z.string().uuid().nullable(),
  taxAmountMinor: z
    .union([z.bigint(), z.string(), z.number()])
    .nullable()
    .optional(),
  isTaxIncluded: z.boolean().optional(),
  status: z
    .enum([
      "unclassified",
      "classified",
      "reviewed",
      "flagged_missing_doc",
      "tax_exempt",
    ])
    .default("classified"),
  taxDocumentId: z.string().uuid().optional(),
});

export async function classifyTransactionTax(
  input: z.input<typeof classifyTxnSchema>,
): Promise<{ ok: true }> {
  return userFacing(async () => {
  const parsed = classifyTxnSchema.parse(input);
  await requireInternalUser();
  const db = requireDb();
  // HF-5: scope UPDATE of multi-tenant dev_transactions by organization_id.
  const organizationId = await requireOrgId();
  await db
    .update(devTransactions)
    .set({
      taxTypeId: parsed.taxTypeId,
      taxAmountMinor:
        parsed.taxAmountMinor != null
          ? toBig(parsed.taxAmountMinor)
          : null,
      isTaxIncluded: parsed.isTaxIncluded ?? null,
      taxClassificationStatus: parsed.status,
      taxDocumentId: parsed.taxDocumentId ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(devTransactions.id, parsed.transactionId),
        eq(devTransactions.organizationId, organizationId),
      ),
    );
  return { ok: true };
});
}

/**
 * Server action: refresh the declaration(s) for one tax type + period in the
 * caller's org. The generator itself lives in ./tax-report-generator (also
 * used by the monthly cron, per org, without a session).
 */
export async function generateTaxPeriodReport(
  input: Parameters<typeof generateTaxPeriodReportForOrg>[0],
): Promise<GeneratedTaxPeriodReport> {
  return userFacing(async () => {
  await requireInternalUser();
  // HF-5: tax_period_reports is multi-tenant (migration 0072).
  const organizationId = await requireOrgId();
  return generateTaxPeriodReportForOrg(input, organizationId);
});
}

const generatePeriodSchema = z.object({
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * ID-TAX (0164) — refresh declarations for EVERY active tax type in one
 * period (the page's "Refresh declarations" button; same path the monthly
 * cron walks, but operator-triggered for an arbitrary period).
 */
export async function generateTaxReportsForPeriod(
  input: z.input<typeof generatePeriodSchema>,
): Promise<
  | { ok: true; generated: number; skipped: number }
  | { ok: false; error: string }
> {
  return userFacing(async () => {
  try {
    await requireInternalUser();
    const parsed = generatePeriodSchema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid input",
      };
    }
    const db = requireDb();
    const organizationId = await requireOrgId();
    const types = await db
      .select({ id: taxTypes.id })
      .from(taxTypes)
      .where(
        and(eq(taxTypes.isActive, true), visibleToOrg(taxTypes.organizationId, organizationId)),
      );
    if (types.length === 0) {
      return { ok: false, error: "No active tax types are configured." };
    }
    let generated = 0;
    let skipped = 0;
    for (const t of types) {
      const out = await generateTaxPeriodReport({
        taxTypeId: t.id,
        periodStart: parsed.data.periodStart,
        periodEnd: parsed.data.periodEnd,
      });
      generated += out.results.filter((r) => !r.skipped).length;
      skipped += out.results.filter((r) => r.skipped).length;
    }
    return { ok: true, generated, skipped };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Generation failed."),
    };
  }
});
}

// =========================================================================
// Read-side queries
// =========================================================================

export async function listActiveTaxTypes() {
  return userFacing(async () => {
  await requireOrgStaff();
  const db = requireDb();
  const organizationId = await requireOrgId();
  return await db
    .select()
    .from(taxTypes)
    .where(and(eq(taxTypes.isActive, true), visibleToOrg(taxTypes.organizationId, organizationId)))
    .orderBy(taxTypes.typeKey);
});
}

export async function listAllTaxTypes() {
  return userFacing(async () => {
  await requireOrgStaff();
  const db = requireDb();
  const organizationId = await requireOrgId();
  return await db
    .select()
    .from(taxTypes)
    .where(visibleToOrg(taxTypes.organizationId, organizationId))
    .orderBy(taxTypes.typeKey);
});
}

export async function findUnclassifiedTransactions(opts?: {
  olderThanDays?: number;
  limit?: number;
}) {
  return userFacing(async () => {
  // Exported from a "use server" module = public RPC: gate + org-scope
  // (was unscoped — returned every tenant's unclassified transactions).
  await requireInternalUser();
  const organizationId = await requireOrgId();
  const db = requireDb();
  const olderThan =
    opts?.olderThanDays != null
      ? new Date(Date.now() - opts.olderThanDays * 24 * 60 * 60 * 1000)
      : null;
  return await db
    .select()
    .from(devTransactions)
    .where(
      and(
        eq(devTransactions.organizationId, organizationId),
        eq(devTransactions.taxClassificationStatus, "unclassified"),
        olderThan
          ? lte(devTransactions.createdAt, olderThan)
          : sql`true`,
      ),
    )
    .limit(opts?.limit ?? 200);
});
}

export async function listTaxPeriodReports() {
  return userFacing(async () => {
  await requireOrgStaff();
  const db = requireDb();
  // 0164: org-scoped like sibling reads (was unscoped).
  const organizationId = await requireOrgId();
  return await db
    .select()
    .from(taxPeriodReports)
    .where(eq(taxPeriodReports.organizationId, organizationId))
    .orderBy(
      desc(taxPeriodReports.periodStart),
      taxPeriodReports.vatDirection,
    );
});
}

const finalizeReportSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["finalized", "submitted"]).default("finalized"),
});

/**
 * Finalize (or mark submitted) a tax period report. Stamps finalizedAt/By
 * and submittedAt, org-scoped. Precondition: all transactions in the
 * period must be classified (unclassifiedTransactionCount === 0) — a
 * filed return must not silently exclude pending transactions. Once
 * submitted, the report is terminal here. (The monthly cron still
 * UPSERTs on (tax_type, period); a follow-up should make it skip
 * finalized/submitted rows so a filed return can't be silently
 * re-aggregated.)
 */
export async function finalizeTaxPeriodReport(
  input: z.input<typeof finalizeReportSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  try {
    const ctx = await requireInternalUser();
    const parsed = finalizeReportSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
    }
    const db = requireDb();
    const organizationId = await requireOrgId();

    const [report] = await db
      .select()
      .from(taxPeriodReports)
      .where(
        and(
          eq(taxPeriodReports.id, parsed.data.id),
          eq(taxPeriodReports.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!report) return { ok: false, error: "Report not found." };
    if (report.unclassifiedTransactionCount > 0) {
      return {
        ok: false,
        error: `Clear the ${report.unclassifiedTransactionCount} unclassified transaction(s) before finalising.`,
      };
    }
    if (report.status === "submitted") {
      return { ok: false, error: "Report is already submitted." };
    }

    const now = new Date();
    await db
      .update(taxPeriodReports)
      .set({
        status: parsed.data.status,
        finalizedAt: report.finalizedAt ?? now,
        finalizedBy: report.finalizedBy ?? ctx.appUser?.id ?? null,
        submittedAt: parsed.data.status === "submitted" ? now : report.submittedAt,
        updatedAt: now,
      })
      .where(
        and(
          eq(taxPeriodReports.id, parsed.data.id),
          eq(taxPeriodReports.organizationId, organizationId),
        ),
      );
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, "Finalize failed.") };
  }
});
}

// =========================================================================
// ID-TAX (0164) — DJP filing
// =========================================================================

/** Mock-parity DJP reference: DJP-<yyyymm>-<6 digits> (Accounting.html). */
function generateDjpReference(periodEnd: string): string {
  const compact = periodEnd.slice(0, 7).replace("-", "");
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `DJP-${compact}-${rand}`;
}

const markFiledSchema = z.object({
  id: z.string().uuid(),
  /** Optional operator-supplied DJP reference; auto-generated when blank. */
  djpReference: z.string().trim().min(3).max(120).optional(),
});

/**
 * Mark one tax declaration as FILED with DJP. Auth-gated like finalize;
 * requires the report to be finalized (or already submitted) first; stamps
 * filed_at / filed_by_user_id / djp_reference; audited. Filing implies
 * submission, so a finalized report is bumped to 'submitted' here.
 */
export async function markTaxPeriodReportFiled(
  input: z.input<typeof markFiledSchema>,
): Promise<
  { ok: true; djpReference: string } | { ok: false; error: string }
> {
  return userFacing(async () => {
  try {
    const ctx = await requireInternalUser();
    const parsed = markFiledSchema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid input",
      };
    }
    const db = requireDb();
    const organizationId = await requireOrgId();

    const [report] = await db
      .select()
      .from(taxPeriodReports)
      .where(
        and(
          eq(taxPeriodReports.id, parsed.data.id),
          eq(taxPeriodReports.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!report) return { ok: false, error: "Report not found." };
    if (report.filedAt) {
      return {
        ok: false,
        error: `Already filed (${report.djpReference ?? "no reference"}).`,
      };
    }
    if (report.status !== "finalized" && report.status !== "submitted") {
      return {
        ok: false,
        error: "Finalize the declaration before filing with DJP.",
      };
    }

    const djpReference =
      parsed.data.djpReference ?? generateDjpReference(report.periodEnd);
    const now = new Date();
    await db
      .update(taxPeriodReports)
      .set({
        status: "submitted",
        submittedAt: report.submittedAt ?? now,
        filedAt: now,
        filedByUserId: ctx.appUser?.id ?? null,
        djpReference,
        updatedAt: now,
      })
      .where(
        and(
          eq(taxPeriodReports.id, parsed.data.id),
          eq(taxPeriodReports.organizationId, organizationId),
        ),
      );

    await recordAuditEvent({
      actorUserId: ctx.appUser?.id ?? null,
      organizationId,
      action: "tax_report.mark_filed",
      entityType: "tax_period_report",
      entityId: report.id,
      before: { status: report.status, djpReference: report.djpReference },
      after: {
        status: "submitted",
        filedAt: now.toISOString(),
        djpReference,
        vatDirection: report.vatDirection,
        period: `${report.periodStart} → ${report.periodEnd}`,
        totalTaxAmountMinor: report.totalTaxAmountMinor.toString(),
      },
    });
    return { ok: true, djpReference };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "Mark-filed failed."),
    };
  }
});
}

const filePeriodSchema = z.object({
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Optional shared DJP reference for the whole filing batch. */
  djpReference: z.string().trim().min(3).max(120).optional(),
});

/**
 * "File taxes" (mock parity) — file EVERY finalized/submitted, not-yet-filed
 * declaration of the period in one shot, stamping one shared DJP reference
 * (the mock stamps a single ref for the whole filing). Refuses while any
 * declaration with nonzero tax is still a draft — a partial filing must not
 * unlock period close.
 */
export async function fileTaxesForPeriod(
  input: z.input<typeof filePeriodSchema>,
): Promise<
  | { ok: true; filed: number; djpReference: string }
  | { ok: false; error: string }
> {
  return userFacing(async () => {
  try {
    const ctx = await requireInternalUser();
    const parsed = filePeriodSchema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "Invalid input",
      };
    }
    const db = requireDb();
    const organizationId = await requireOrgId();

    const reports = await db
      .select()
      .from(taxPeriodReports)
      .where(
        and(
          eq(taxPeriodReports.organizationId, organizationId),
          eq(taxPeriodReports.periodStart, parsed.data.periodStart),
          eq(taxPeriodReports.periodEnd, parsed.data.periodEnd),
          sql`${taxPeriodReports.status} <> 'archived'`,
        ),
      );
    if (reports.length === 0) {
      return {
        ok: false,
        error:
          "No tax declarations exist for this period. Generate reports first.",
      };
    }

    const blockingDrafts = reports.filter(
      (r) =>
        !r.filedAt &&
        r.status !== "finalized" &&
        r.status !== "submitted" &&
        r.totalTaxAmountMinor !== 0n,
    );
    if (blockingDrafts.length > 0) {
      return {
        ok: false,
        error: `Finalize these declarations first: ${blockingDrafts
          .map((r) => r.vatDirection ?? "aggregate")
          .join(", ")}.`,
      };
    }

    const eligible = reports.filter(
      (r) =>
        !r.filedAt && (r.status === "finalized" || r.status === "submitted"),
    );
    if (eligible.length === 0) {
      return {
        ok: false,
        error: "Nothing to file — every declaration is already filed.",
      };
    }

    const djpReference =
      parsed.data.djpReference ?? generateDjpReference(parsed.data.periodEnd);
    const now = new Date();
    for (const r of eligible) {
      await db
        .update(taxPeriodReports)
        .set({
          status: "submitted",
          submittedAt: r.submittedAt ?? now,
          filedAt: now,
          filedByUserId: ctx.appUser?.id ?? null,
          djpReference,
          updatedAt: now,
        })
        .where(
          and(
            eq(taxPeriodReports.id, r.id),
            eq(taxPeriodReports.organizationId, organizationId),
          ),
        );
    }

    await recordAuditEvent({
      actorUserId: ctx.appUser?.id ?? null,
      organizationId,
      action: "tax_report.file_period",
      entityType: "tax_period_report",
      entityId: eligible[0].id,
      after: {
        djpReference,
        filedAt: now.toISOString(),
        period: `${parsed.data.periodStart} → ${parsed.data.periodEnd}`,
        reportIds: eligible.map((r) => r.id),
        directions: eligible.map((r) => r.vatDirection ?? "aggregate"),
      },
    });
    return { ok: true, filed: eligible.length, djpReference };
  } catch (e) {
    return {
      ok: false,
      error: errorText(e, "File taxes failed."),
    };
  }
});
}

function toBig(v: bigint | string | number): bigint {
  if (typeof v === "bigint") return v;
  return BigInt(typeof v === "number" ? Math.trunc(v) : v);
}
