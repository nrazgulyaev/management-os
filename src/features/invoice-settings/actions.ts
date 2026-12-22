"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { getDb } from "@/lib/db/client";
import { orgInvoiceSettings } from "@/lib/db/schema/org-invoice-settings";
import {
  INVOICE_SETTINGS_FIELDS,
  INVOICE_SETTINGS_PATH,
  INVOICE_SETTINGS_PERMISSION,
  lastFour,
  validateInvoiceSettings,
  type InvoiceSettingsField,
} from "@/lib/development/invoice-settings-pure";

export type InvoiceSettingsResult =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Partial<Record<InvoiceSettingsField, string>> };

/** Save the calling org's invoice issuer and bank details. Org comes only from the session. */
export async function saveInvoiceSettingsAction(
  input: Partial<Record<InvoiceSettingsField, string>>,
): Promise<InvoiceSettingsResult> {
  const ctx = await requirePermission(INVOICE_SETTINGS_PERMISSION);
  const organizationId = await requireOrgId();
  const actor = ctx.appUser?.id ?? null;
  const v = validateInvoiceSettings(input ?? {});
  if (!v.ok) return { ok: false, error: "Fix the highlighted fields.", fieldErrors: v.errors };
  const db = getDb();
  if (!db || !actor) return { ok: false, error: "Sign in to change invoice details." };

  await db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(orgInvoiceSettings)
      .where(eq(orgInvoiceSettings.organizationId, organizationId))
      .for("update");
    const values = { ...v.value, updatedByUserId: actor, updatedAt: new Date() };
    const [row] = await tx
      .insert(orgInvoiceSettings)
      .values({ organizationId, ...values })
      .onConflictDoUpdate({ target: orgInvoiceSettings.organizationId, set: values })
      .returning({ id: orgInvoiceSettings.id });
    // Fraud-sensitive: written in the same transaction, so a change is never
    // saved without its record. Account numbers appear as last 4 digits only.
    await recordAuditEvent(
      {
        organizationId,
        actorUserId: actor,
        action: "invoice_settings.updated",
        entityType: "org_invoice_settings",
        entityId: row.id,
        metadata: {
          changedFields: INVOICE_SETTINGS_FIELDS.filter((f) => (before?.[f] ?? null) !== v.value[f]),
          accountLast4: lastFour(v.value.bankAccountNumber),
          previousAccountLast4: lastFour(before?.bankAccountNumber),
        },
      },
      { tx },
    );
  });

  revalidatePath(INVOICE_SETTINGS_PATH);
  return { ok: true };
}
