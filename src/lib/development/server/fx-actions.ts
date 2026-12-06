import { dbErrorText, isUniqueViolation } from "@/lib/db/errors";
import "server-only";

import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { devFxSnapshots } from "@/lib/db/schema/dev-finance";
import { getOrganizationByCode } from "@/lib/development/server/organizations/organization-queries";

/**
 * DATA-1: FX snapshots are platform reference data — `snapshot_date` is
 * UNIQUE across all orgs, so every tenant reads the same daily rate. The
 * NOT NULL `organization_id` (migration 0072) is stamped with the platform
 * org (ARCONIQUE_DEFAULT), never the caller's org.
 */
export async function fxSnapshotOwnerOrgId(): Promise<string> {
  const org = await getOrganizationByCode("ARCONIQUE_DEFAULT");
  if (!org) throw new Error("ARCONIQUE_DEFAULT organization missing — cannot record FX snapshot");
  return org.id;
}

const recordSchema = z.object({
  snapshotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  baseCurrency: z.literal("USD").default("USD"),
  rateIdr: z.string().regex(/^\d+(\.\d+)?$/),
  rateRub: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .optional()
    .nullable(),
  rateEur: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .optional()
    .nullable(),
  rateUsdt: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .default("1.0"),
  rateCny: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .optional()
    .nullable(),
  source: z
    .enum(["manual", "api", "wise", "xe", "custom"])
    .default("manual"),
  notes: z.string().optional().nullable(),
});

export async function recordFXSnapshot(
  input: z.input<typeof recordSchema>,
): Promise<{ id: string; snapshotDate: string }> {
  const parsed = recordSchema.parse(input);
  const db = requireDb();
  const organizationId = await fxSnapshotOwnerOrgId();
  const [row] = await db
    .insert(devFxSnapshots)
    .values({
      organizationId,
      snapshotDate: parsed.snapshotDate,
      baseCurrency: parsed.baseCurrency,
      rateIdr: parsed.rateIdr,
      rateRub: parsed.rateRub ?? null,
      rateEur: parsed.rateEur ?? null,
      rateUsdt: parsed.rateUsdt,
      rateCny: parsed.rateCny ?? null,
      source: parsed.source,
      notes: parsed.notes ?? null,
    })
    .returning({
      id: devFxSnapshots.id,
      snapshotDate: devFxSnapshots.snapshotDate,
    });
  return { id: row.id, snapshotDate: String(row.snapshotDate) };
}

export async function bulkRecordFXSnapshots(
  rows: z.input<typeof recordSchema>[],
): Promise<{ inserted: number; skipped: number }> {
  let inserted = 0;
  let skipped = 0;
  for (const input of rows) {
    try {
      await recordFXSnapshot(input);
      inserted += 1;
    } catch (err) {
      const msg = dbErrorText(err);
      if (isUniqueViolation(err)) {
        skipped += 1;
      } else {
        throw err;
      }
    }
  }
  return { inserted, skipped };
}
