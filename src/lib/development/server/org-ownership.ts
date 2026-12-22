import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type { getDb } from "@/lib/db/client";
import { projects } from "@/lib/db/schema/projects";
import { vendors } from "@/lib/db/schema/site-operations";
import { contacts } from "@/lib/db/schema/contacts";
import { suppliers } from "@/lib/db/schema/inventory";
import { villas } from "@/lib/db/schema/projects";
import { orgOfVilla } from "@/lib/tenancy/row-owner";
import { devCostCategories, devCommitmentsLedger } from "@/lib/db/schema/dev-finance";

/**
 * SEC-2 (Stage 10.7 audit) — write-side ownership assertions.
 *
 * Several create actions derive `organizationId` server-side but insert
 * foreign keys (projectId, vendorId, categoryId, …) exactly as the client
 * posted them. With the dropdowns leaking other orgs' rows, that allowed a
 * row in org A to point at org B's project/vendor. Call this before the
 * insert: it throws unless every non-null id belongs to `organizationId`.
 */
type Db = NonNullable<ReturnType<typeof getDb>>;

export type OwnedRefs = {
  projectId?: string | null;
  villaId?: string | null;
  supplierId?: string | null;
  vendorId?: string | null;
  contactId?: string | null;
  categoryId?: string | null;
  commitmentLedgerId?: string | null;
};

export class ForeignReferenceError extends Error {
  readonly code = "FOREIGN_REFERENCE";
  constructor(field: string) {
    super(`${field} does not belong to your organization`);
  }
}

export async function assertRefsInOrg(
  db: Db,
  organizationId: string,
  refs: OwnedRefs,
): Promise<void> {
  const checks: Array<[string, Promise<{ id: string }[]>]> = [];
  if (refs.projectId) {
    checks.push(["projectId", db.select({ id: projects.id }).from(projects)
      .where(and(eq(projects.id, refs.projectId), eq(projects.organizationId, organizationId))).limit(1)]);
  }
  if (refs.villaId) {
    checks.push(["villaId", db.select({ id: villas.id }).from(villas)
      .where(and(eq(villas.id, refs.villaId), sql`${orgOfVilla(villas.id)} = ${organizationId}`)).limit(1)]);
  }
  if (refs.supplierId) {
    checks.push(["supplierId", db.select({ id: suppliers.id }).from(suppliers)
      .where(and(eq(suppliers.id, refs.supplierId), eq(suppliers.organizationId, organizationId))).limit(1)]);
  }
  if (refs.vendorId) {
    checks.push(["vendorId", db.select({ id: vendors.id }).from(vendors)
      .where(and(eq(vendors.id, refs.vendorId), eq(vendors.organizationId, organizationId))).limit(1)]);
  }
  if (refs.contactId) {
    checks.push(["contactId", db.select({ id: contacts.id }).from(contacts)
      .where(and(eq(contacts.id, refs.contactId), eq(contacts.organizationId, organizationId))).limit(1)]);
  }
  if (refs.categoryId) {
    checks.push(["categoryId", db.select({ id: devCostCategories.id }).from(devCostCategories)
      .where(and(eq(devCostCategories.id, refs.categoryId), eq(devCostCategories.organizationId, organizationId))).limit(1)]);
  }
  if (refs.commitmentLedgerId) {
    checks.push(["commitmentLedgerId", db.select({ id: devCommitmentsLedger.id }).from(devCommitmentsLedger)
      .where(and(eq(devCommitmentsLedger.id, refs.commitmentLedgerId), eq(devCommitmentsLedger.organizationId, organizationId))).limit(1)]);
  }
  const results = await Promise.all(checks.map(([, q]) => q));
  results.forEach((rows, i) => {
    if (rows.length === 0) throw new ForeignReferenceError(checks[i][0]);
  });
}

