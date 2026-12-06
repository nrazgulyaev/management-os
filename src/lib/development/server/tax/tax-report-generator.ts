import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { taxTypes, taxPeriodReports } from "@/lib/db/schema/tax";
import { devTransactions } from "@/lib/db/schema/dev-finance";
import { visibleToOrg } from "@/lib/development/server/reference-scope";
import { taxDirectionKind } from "@/lib/development/server/tax/tax-kind";

/**
 * Tax period report generator — server-only, never an RPC.
 *
 * Split out of the "use server" tax-actions module so the monthly cron can
 * run it for each organization without a signed-in user (before, the job
 * called the server action, whose requireInternalUser() threw for every
 * tax type — no declaration was ever auto-generated). Callers authenticate
 * first (the server action) or iterate orgs themselves (the cron) and pass
 * the organization explicitly.
 */

export type GeneratedTaxPeriodReport = {
  id: string;
  transactionCount: number;
  results: GeneratedReportResult[];
};

const generateReportSchema = z.object({
  taxTypeId: z.string().uuid(),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

// ID-TAX direction classification for a tax type lives in
// src/lib/development/server/tax/tax-kind.ts (extracted for the compliance
// trio so the e-Faktur export + bukti potong register match this file
// exactly — a "use server" module may only export async functions).

/**
 * ID-TAX (0164) — VAT direction is derived from dev_transactions.direction:
 *   * 'inflow'  → OUTPUT VAT (e-Faktur PPN Keluaran): money received from a
 *     sale, the 11% PPN on it was COLLECTED from the customer and is owed
 *     to DJP.
 *   * 'outflow' → INPUT VAT (e-Faktur PPN Masukan): money paid to a
 *     supplier, the PPN on it was PAID and is creditable against output.
 *   * 'internal_transfer' → excluded from VAT reports entirely (moving
 *     money between own accounts is not a taxable supply).
 * Withholding (PPh) and general types aggregate ALL directions, exactly
 * like the pre-0164 aggregation, so non-VAT numbers do not shift.
 */
const VAT_DIRECTION_FILTER: Record<"output" | "input", string> = {
  output: "inflow",
  input: "outflow",
};

export interface GeneratedReportResult {
  id: string;
  vatDirection: "output" | "input" | "withholding" | null;
  transactionCount: number;
  /** True when the row was left untouched because it is submitted/filed. */
  skipped: boolean;
  skipReason?: string;
}

async function aggregateWindow(
  db: ReturnType<typeof requireDb>,
  args: {
    organizationId: string;
    taxTypeId: string;
    periodStart: string;
    periodEnd: string;
    /** dev_transactions.direction to restrict to (VAT split), or null = all. */
    txnDirection: string | null;
  },
): Promise<{
  txnCount: number;
  unclassCount: number;
  taxable: bigint;
  taxTotal: bigint;
}> {
  const [agg] = await db.execute<{
    txn_count: number;
    unclass_count: number;
    taxable: string;
    tax_total: string;
  }>(sql`
    SELECT
      count(*)::int AS txn_count,
      count(*) FILTER (WHERE tax_classification_status = 'unclassified')::int AS unclass_count,
      coalesce(sum(amount_usd_minor), 0)::text AS taxable,
      coalesce(sum(tax_amount_minor), 0)::text AS tax_total
    FROM dev_transactions
    WHERE transaction_date >= ${args.periodStart}::date
      AND transaction_date <= ${args.periodEnd}::date
      AND tax_type_id = ${args.taxTypeId}
      AND organization_id = ${args.organizationId}
      ${args.txnDirection ? sql`AND direction = ${args.txnDirection}` : sql``}
  `);
  return {
    txnCount: agg?.txn_count ?? 0,
    unclassCount: agg?.unclass_count ?? 0,
    taxable: BigInt(agg?.taxable ?? "0"),
    taxTotal: BigInt(agg?.tax_total ?? "0"),
  };
}

/**
 * Generate (or refresh) the tax_period_report(s) for one tax type ×
 * period by aggregating dev_transactions in the window.
 *
 * 0164 changes vs the original:
 *   1. VAT-class types (PPN) produce TWO reports — vat_direction 'output'
 *      (inflow transactions) and 'input' (outflow) — see the direction
 *      mapping doc above. PPh-class → one 'withholding' report; everything
 *      else → one direction-less report (legacy behaviour).
 *   2. The blind ON CONFLICT upsert is gone: a report that is already
 *      submitted or filed is NEVER overwritten (returned as skipped) —
 *      closes the admitted cron-overwrite integrity hole.
 *   3. The aggregation window is org-scoped (it previously summed
 *      dev_transactions across ALL organizations into the caller's report).
 *   4. When a VAT type is split, a leftover pre-0164 direction-less DRAFT
 *      row for the same (type, period) is archived (it mixed both
 *      directions); finalized/submitted legacy rows are left untouched.
 *
 * Return shape stays cron-compatible: `id` + `transactionCount` (sum over
 * generated rows), plus the per-direction breakdown in `results`.
 */
export async function generateTaxPeriodReportForOrg(
  input: z.input<typeof generateReportSchema>,
  organizationId: string,
): Promise<GeneratedTaxPeriodReport> {
  const parsed = generateReportSchema.parse(input);
  const db = requireDb();

  const [taxType] = await db
    .select({
      id: taxTypes.id,
      typeKey: taxTypes.typeKey,
      displayName: taxTypes.displayName,
    })
    .from(taxTypes)
    .where(
      and(
        eq(taxTypes.id, parsed.taxTypeId),
        visibleToOrg(taxTypes.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!taxType) throw new Error("Tax type not found.");

  const kind = taxDirectionKind(taxType);
  const targets: Array<"output" | "input" | "withholding" | null> =
    kind === "vat"
      ? ["output", "input"]
      : kind === "withholding"
        ? ["withholding"]
        : [null];

  const results: GeneratedReportResult[] = [];

  for (const direction of targets) {
    const txnDirection =
      direction === "output" || direction === "input"
        ? VAT_DIRECTION_FILTER[direction]
        : null;
    const agg = await aggregateWindow(db, {
      organizationId,
      taxTypeId: parsed.taxTypeId,
      periodStart: parsed.periodStart,
      periodEnd: parsed.periodEnd,
      txnDirection,
    });

    const [existing] = await db
      .select()
      .from(taxPeriodReports)
      .where(
        and(
          eq(taxPeriodReports.organizationId, organizationId),
          eq(taxPeriodReports.taxTypeId, parsed.taxTypeId),
          eq(taxPeriodReports.periodStart, parsed.periodStart),
          eq(taxPeriodReports.periodEnd, parsed.periodEnd),
          direction === null
            ? isNull(taxPeriodReports.vatDirection)
            : eq(taxPeriodReports.vatDirection, direction),
        ),
      )
      .limit(1);

    if (existing) {
      // 0164 integrity fix: never overwrite a submitted/filed declaration.
      if (existing.status === "submitted" || existing.filedAt !== null) {
        results.push({
          id: existing.id,
          vatDirection: direction,
          transactionCount: existing.transactionCount,
          skipped: true,
          skipReason: existing.filedAt
            ? "Already filed with DJP — refresh refused."
            : "Already submitted — refresh refused.",
        });
        continue;
      }
      await db
        .update(taxPeriodReports)
        .set({
          totalTaxableAmountMinor: agg.taxable,
          totalTaxAmountMinor: agg.taxTotal,
          transactionCount: agg.txnCount,
          unclassifiedTransactionCount: agg.unclassCount,
          generatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(taxPeriodReports.id, existing.id),
            eq(taxPeriodReports.organizationId, organizationId),
          ),
        );
      results.push({
        id: existing.id,
        vatDirection: direction,
        transactionCount: agg.txnCount,
        skipped: false,
      });
      continue;
    }

    const [row] = await db
      .insert(taxPeriodReports)
      .values({
        organizationId,
        taxTypeId: parsed.taxTypeId,
        periodStart: parsed.periodStart,
        periodEnd: parsed.periodEnd,
        vatDirection: direction,
        totalTaxableAmountMinor: agg.taxable,
        totalTaxAmountMinor: agg.taxTotal,
        transactionCount: agg.txnCount,
        unclassifiedTransactionCount: agg.unclassCount,
      })
      .returning({ id: taxPeriodReports.id });
    results.push({
      id: row.id,
      vatDirection: direction,
      transactionCount: agg.txnCount,
      skipped: false,
    });
  }

  // 0164: archive a leftover direction-less DRAFT row for a now-split VAT
  // type — its totals mixed output+input and would double-count in KPIs.
  if (kind === "vat") {
    await db
      .update(taxPeriodReports)
      .set({
        status: "archived",
        notes: sql`coalesce(${taxPeriodReports.notes} || ' ', '') || '[0164] Superseded by the output/input direction split.'`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(taxPeriodReports.taxTypeId, parsed.taxTypeId),
          eq(taxPeriodReports.periodStart, parsed.periodStart),
          eq(taxPeriodReports.periodEnd, parsed.periodEnd),
          isNull(taxPeriodReports.vatDirection),
          eq(taxPeriodReports.status, "draft"),
          isNull(taxPeriodReports.filedAt),
          eq(taxPeriodReports.organizationId, organizationId),
        ),
      );
  }

  const generated = results.filter((r) => !r.skipped);
  return {
    id: (generated[0] ?? results[0]).id,
    transactionCount: generated.reduce((n, r) => n + r.transactionCount, 0),
    results,
  };
}

