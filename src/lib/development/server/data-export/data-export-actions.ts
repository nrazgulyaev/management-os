"use server";
import "server-only";

import { eq, and } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { dataExportRequests } from "@/lib/db/schema/saas";
import { requireOrgId } from "@/features/auth/require-org";
import { requireInternalUser } from "@/features/auth/permissions";
import {
  formatExport,
  type ExportFormat,
  type ExportTable,
} from "./export-helpers";
import { userFacing } from "@/lib/errors/user-error-pure";

// SECURITY: organizationId and requestedBy are NEVER trusted from the client —
// the export cron faithfully dumps req.organizationId's full dataset, so a
// client-supplied org would exfiltrate another tenant's data. Both are derived
// server-side below.
const requestSchema = z.object({
  exportScope: z.enum([
    "full_organization",
    "projects_only",
    "financials_only",
    "users_only",
    "ai_logs_only",
    "custom_subset",
  ]),
  customTables: z.array(z.string()).optional(),
  exportFormat: z.enum(["json", "csv", "sql"]).default("json"),
  notes: z.string().max(500).optional(),
});

export async function requestDataExport(input: z.input<typeof requestSchema>) {
  return userFacing(async () => {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message };
  }
  // Derive org + requester server-side; do not trust client input.
  const ctx = await requireInternalUser();
  const requestedBy = ctx.appUser?.id;
  if (!requestedBy) return { ok: false as const, error: "Not authorized" };
  const organizationId = await requireOrgId();
  const db = getDb();
  if (!db) return { ok: false as const, error: "DB not configured" };
  const inserted = await db
    .insert(dataExportRequests)
    .values({
      organizationId,
      requestedBy,
      exportScope: parsed.data.exportScope,
      customTables: parsed.data.customTables ?? null,
      exportFormat: parsed.data.exportFormat,
      notes: parsed.data.notes ?? null,
    })
    .returning({ id: dataExportRequests.id });
  return { ok: true as const, exportRequestId: inserted[0].id };
});
}

export async function listExportRequestsForOrg(organizationId: string) {
  return userFacing(async () => {
  // Exported from a "use server" module = public RPC whose rows carry the
  // export download URL: only the caller's own org may be listed.
  await requireInternalUser();
  if (organizationId !== (await requireOrgId())) return [];
  const db = getDb();
  if (!db) return [];
  return db
    .select()
    .from(dataExportRequests)
    .where(
      and(
        eq(dataExportRequests.organizationId, organizationId),
      ),
    );
});
}
