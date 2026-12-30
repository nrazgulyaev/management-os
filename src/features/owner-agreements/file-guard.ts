import "server-only";
import { and, eq } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { ownerAgreements } from "@/lib/db/schema/owner-agreements";

export const AGREEMENT_FILE = "This is the contract of an owner's agreement. Open the agreement to replace or remove it.";

export async function isAgreementFile(db: Pick<DB, "select">, documentId: string, organizationId: string): Promise<boolean> {
  const [row] = await db.select({ id: ownerAgreements.id }).from(ownerAgreements).where(and(eq(ownerAgreements.documentId, documentId), eq(ownerAgreements.organizationId, organizationId))).limit(1);
  return Boolean(row);
}
