/**
 * Writes contract templates + payment schemes for ONE company. Internal
 * helpers (no "use server"): callers authorize and pass the session's
 * organizationId; every read/write here is scoped by it.
 */

import { and, count, eq } from "drizzle-orm";
import type { getDb } from "@/lib/db/client";
import {
  contractGroups,
  contractTemplateComponents,
  contractTemplates,
  salesSchemeMilestones,
  salesSchemes,
} from "@/lib/db/schema/sales";
import { projects } from "@/lib/db/schema/projects";
import {
  STANDARD_CONTRACT_TEMPLATES,
  STANDARD_SALES_SCHEMES,
  validateScheme,
  validateTemplate,
  type NormalizedComponent,
  type NormalizedMilestone,
} from "@/lib/development/contract-setup-pure";

type Db = NonNullable<ReturnType<typeof getDb>>;
type DbLike = Pick<Db, "select" | "insert" | "update" | "delete">;

const componentRows = (templateId: string, cs: NormalizedComponent[]) =>
  cs.map((c) => ({
    templateId,
    sequence: c.sequence,
    componentType: c.componentType,
    componentName: c.componentName,
    defaultAmountFormula: c.defaultAmountFormula,
    defaultPercentValue: c.defaultPercentValue === null ? null : String(c.defaultPercentValue),
    defaultTaxRate: String(c.defaultTaxRate),
    defaultTaxBearer: c.defaultTaxBearer,
    defaultSplitPercent: c.defaultSplitPercent === null ? null : String(c.defaultSplitPercent),
    description: c.description,
  }));

const milestoneRows = (salesSchemeId: string, ms: NormalizedMilestone[]) =>
  ms.map((m) => ({
    salesSchemeId,
    sequence: m.sequence,
    name: m.name,
    triggerType: m.triggerType,
    triggerValue: m.triggerValue === null ? null : String(m.triggerValue),
    collectionPercent: String(m.collectionPercent),
    preInvoiceDaysBeforeTrigger: m.preInvoiceDaysBeforeTrigger,
    dueDaysAfterInvoice: m.dueDaysAfterInvoice,
    isFinalPayment: m.isFinalPayment,
  }));

export async function templateInUse(db: DbLike, organizationId: string, id: string) {
  const [r] = await db
    .select({ n: count() })
    .from(contractGroups)
    .where(and(eq(contractGroups.templateId, id), eq(contractGroups.organizationId, organizationId)));
  return Number(r?.n ?? 0) > 0;
}

export async function schemeInUse(db: DbLike, organizationId: string, id: string) {
  const [r] = await db
    .select({ n: count() })
    .from(contractGroups)
    .where(and(eq(contractGroups.salesSchemeId, id), eq(contractGroups.organizationId, organizationId)));
  return Number(r?.n ?? 0) > 0;
}

export async function projectBelongsToOrg(db: DbLike, organizationId: string, projectId: string) {
  const [p] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return !!p;
}

export async function insertTemplate(
  db: DbLike,
  organizationId: string,
  v: { name: string; description: string | null; applicableTo: string; components: NormalizedComponent[] },
  createdBy: string | null,
): Promise<string | null> {
  const [row] = await db
    .insert(contractTemplates)
    .values({ organizationId, name: v.name, description: v.description, applicableTo: v.applicableTo, createdBy })
    .onConflictDoNothing()
    .returning({ id: contractTemplates.id });
  if (!row) return null; // same name already exists in this company
  await db.insert(contractTemplateComponents).values(componentRows(row.id, v.components));
  return row.id;
}

/** Replace name/description/parts. Caller checks ownership + not in use. */
export async function replaceTemplate(
  db: DbLike,
  organizationId: string,
  id: string,
  v: { name: string; description: string | null; applicableTo: string; components: NormalizedComponent[] },
) {
  const updated = await db
    .update(contractTemplates)
    .set({ name: v.name, description: v.description, applicableTo: v.applicableTo, updatedAt: new Date() })
    .where(and(eq(contractTemplates.id, id), eq(contractTemplates.organizationId, organizationId)))
    .returning({ id: contractTemplates.id });
  if (updated.length === 0) return false;
  await db.delete(contractTemplateComponents).where(eq(contractTemplateComponents.templateId, id));
  await db.insert(contractTemplateComponents).values(componentRows(id, v.components));
  return true;
}

export async function insertScheme(
  db: DbLike,
  organizationId: string,
  v: { name: string; description: string | null; projectId: string | null; milestones: NormalizedMilestone[] },
  createdBy: string | null,
): Promise<string> {
  const [row] = await db
    .insert(salesSchemes)
    .values({ organizationId, projectId: v.projectId, name: v.name, description: v.description, createdBy })
    .returning({ id: salesSchemes.id });
  await db.insert(salesSchemeMilestones).values(milestoneRows(row.id, v.milestones));
  return row.id;
}

export async function replaceScheme(
  db: DbLike,
  organizationId: string,
  id: string,
  v: { name: string; description: string | null; projectId: string | null; milestones: NormalizedMilestone[] },
) {
  const updated = await db
    .update(salesSchemes)
    .set({ name: v.name, description: v.description, projectId: v.projectId, updatedAt: new Date() })
    .where(and(eq(salesSchemes.id, id), eq(salesSchemes.organizationId, organizationId)))
    .returning({ id: salesSchemes.id });
  if (updated.length === 0) return false;
  await db.delete(salesSchemeMilestones).where(eq(salesSchemeMilestones.salesSchemeId, id));
  await db.insert(salesSchemeMilestones).values(milestoneRows(id, v.milestones));
  return true;
}

/** Adds the standard templates/schemes whose NAME this company doesn't have yet. */
export async function installStandardContractSet(
  db: DbLike,
  organizationId: string,
): Promise<{ templatesAdded: number; schemesAdded: number }> {
  const haveT = new Set(
    (
      await db
        .select({ name: contractTemplates.name })
        .from(contractTemplates)
        .where(eq(contractTemplates.organizationId, organizationId))
    ).map((r) => r.name),
  );
  let templatesAdded = 0;
  for (const t of STANDARD_CONTRACT_TEMPLATES) {
    if (haveT.has(t.name)) continue;
    const v = validateTemplate(t);
    if (!v.ok) throw new Error(`standard template ${t.name}: ${v.error}`);
    if (await insertTemplate(db, organizationId, v.value, null)) templatesAdded += 1;
  }
  const haveS = new Set(
    (
      await db
        .select({ name: salesSchemes.name })
        .from(salesSchemes)
        .where(eq(salesSchemes.organizationId, organizationId))
    ).map((r) => r.name),
  );
  let schemesAdded = 0;
  for (const s of STANDARD_SALES_SCHEMES) {
    if (haveS.has(s.name)) continue;
    const v = validateScheme(s);
    if (!v.ok) throw new Error(`standard scheme ${s.name}: ${v.error}`);
    await insertScheme(db, organizationId, v.value, null);
    schemesAdded += 1;
  }
  return { templatesAdded, schemesAdded };
}
