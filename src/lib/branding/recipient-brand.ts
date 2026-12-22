import "server-only";

import { sql } from "drizzle-orm";
import { getDb, rowsOf } from "@/lib/db/client";
import { getOrgBranding } from "./branding-queries";
import { defaultBrand, type OrgBrand } from "./branding-pure";

/**
 * Brand for an invitation / sign-in-link email. `organizationId` is the org of
 * the recipient record the caller loaded. If the address is also known to
 * another organization (login, buyer, owner or investor contact), or anything
 * is unknown, the default brand is used.
 */
export async function getRecipientBrand(
  organizationId: string | null | undefined,
  email: string,
): Promise<OrgBrand> {
  const address = email.trim().toLowerCase();
  const db = getDb();
  if (!organizationId || !address || !db) return defaultBrand();
  try {
    const rows = rowsOf<{ organization_id: string }>(
      await db.execute(sql`
        SELECT organization_id FROM app_users WHERE lower(email) = ${address}
        UNION SELECT organization_id FROM buyers WHERE lower(primary_email) = ${address}
        UNION SELECT organization_id FROM owners WHERE lower(email) = ${address}
        UNION SELECT organization_id FROM investors WHERE lower(contact_email) = ${address}
        UNION SELECT i.organization_id FROM investors i JOIN contacts c ON c.id = i.contact_id
               WHERE lower(c.email) = ${address}
      `),
    );
    if (rows.some((r) => r.organization_id && r.organization_id !== organizationId)) return defaultBrand();
    return getOrgBranding(organizationId);
  } catch {
    return defaultBrand();
  }
}
