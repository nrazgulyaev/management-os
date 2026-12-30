import "server-only";

import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { documents } from "@/lib/db/schema/documents";
import { getOwnerIdsForCurrentUser } from "@/features/access-grants/services";
import { getOwnerOrgId } from "@/features/owner-portal/owner-context";
import { documentOwnedByOrg } from "@/features/storage/document-scope";

/**
 * What these owners may see, for the list and for the download alike: a document
 * that is shown to owners AND is about one of them, their villa, its complex, a
 * booking or a repair there. Neither half is enough: a contract tagged to the
 * owner can still be a draft, and one owner's paper is not for the others.
 * Papers of another company never match, whatever they are tagged to.
 */
export async function documentsForOwners(ownerIds: string[]): Promise<SQL> {
  const companies = new Set((await Promise.all(ownerIds.map(getOwnerOrgId))).filter((id) => id !== null));
  if (companies.size === 0) return sql`false`;
  const mine = sql`select os.villa_id from ownership_shares os where os.status = 'active' and os.owner_id in ${ownerIds}`;
  const about = (type: string, ids: SQL) => and(eq(documents.entityType, type), sql`${documents.entityId} in (${ids})`);
  return and(
    eq(documents.status, "active"),
    or(...[...companies].map((organizationId) => documentOwnedByOrg(organizationId))),
    or(eq(documents.visibleToOwner, true), inArray(documents.visibility, ["owner", "owner_visible", "public"])),
    or(
      and(eq(documents.entityType, "owner"), inArray(documents.entityId, ownerIds)),
      about("villa", mine),
      about("project", sql`select v.project_id from villas v where v.id in (${mine})`),
      about("booking", sql`select b.id from bookings b where b.villa_id in (${mine})`),
      about("maintenance", sql`select m.id from maintenance_tickets m where m.villa_id in (${mine})`),
    ),
  )!;
}

/** The shared download route only checks the company; this one checks the person. */
export async function ownerCanAccessDocument(documentId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const ownerIds = await getOwnerIdsForCurrentUser();
  if (ownerIds.length === 0) return false;
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.id, documentId), await documentsForOwners(ownerIds)))
    .limit(1);
  return Boolean(row);
}
