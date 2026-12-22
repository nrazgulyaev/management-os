"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db/client";
import { chartOfAccounts, glExportAccountMappings } from "@/lib/db/schema/general-ledger";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { errorText, userFacing } from "@/lib/errors/user-error-pure";

const schema = z.object({
  system: z.enum(["xero", "jurnal"]),
  accountCode: z.string().min(1).max(40),
  /** Empty clears the mapping. */
  externalCode: z.string().max(20).optional(),
  externalName: z.string().max(120).optional(),
});

/** Set / clear one account-code mapping for the caller's org. */
export async function setAccountMapping(
  input: z.input<typeof schema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return userFacing(async () => {
  try {
    const me = await requireInternalUser();
    const organizationId = await requireOrgId();
    const p = schema.parse(input);
    const db = requireDb();
    const [acct] = await db
      .select({ id: chartOfAccounts.id })
      .from(chartOfAccounts)
      .where(and(eq(chartOfAccounts.organizationId, organizationId), eq(chartOfAccounts.code, p.accountCode)))
      .limit(1);
    if (!acct) return { ok: false, error: "Account not found in your chart of accounts." };
    const ext = (p.externalCode ?? "").trim();
    if (ext && !/^[A-Za-z0-9._\-]{1,20}$/.test(ext)) {
      return { ok: false, error: "External code may contain letters, digits, dot, dash, underscore (max 20)." };
    }
    if (!ext) {
      await db
        .delete(glExportAccountMappings)
        .where(
          and(
            eq(glExportAccountMappings.organizationId, organizationId),
            eq(glExportAccountMappings.system, p.system),
            eq(glExportAccountMappings.accountCode, p.accountCode),
          ),
        );
    } else {
      const name = (p.externalName ?? "").trim() || null;
      await db
        .insert(glExportAccountMappings)
        .values({ organizationId, system: p.system, accountCode: p.accountCode, externalCode: ext, externalName: name, updatedBy: me.appUser?.id ?? null })
        .onConflictDoUpdate({
          target: [glExportAccountMappings.organizationId, glExportAccountMappings.system, glExportAccountMappings.accountCode],
          set: { externalCode: ext, externalName: name, updatedBy: me.appUser?.id ?? null, updatedAt: new Date() },
        });
    }
    await recordAuditEvent({
      organizationId,
      actorUserId: me.appUser?.id ?? null,
      action: ext ? "gl_export.mapping_set" : "gl_export.mapping_cleared",
      entityType: "chart_of_accounts",
      entityId: acct.id,
      metadata: { system: p.system, accountCode: p.accountCode, externalCode: ext || null },
    });
    revalidatePath("/development-os/finance/general-ledger/export");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e, "Could not save the mapping.") };
  }
});
}
