import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgInvoiceSettings } from "@/lib/db/schema/org-invoice-settings";

/** One organization's issuer details. `organizationId` comes from the session or the contract. */
export async function getInvoiceSettings(organizationId: string): Promise<typeof orgInvoiceSettings.$inferSelect | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db
    .select()
    .from(orgInvoiceSettings)
    .where(eq(orgInvoiceSettings.organizationId, organizationId))
    .limit(1);
  return row ?? null;
}
