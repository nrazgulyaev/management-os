"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { recordAuditEvent } from "@/features/audit/services";
import { getDb } from "@/lib/db/client";
import { contractTemplates, salesSchemes } from "@/lib/db/schema/sales";
import {
  validateScheme,
  validateTemplate,
  type SchemeInput,
  type TemplateInput,
} from "@/lib/development/contract-setup-pure";
import {
  insertScheme,
  insertTemplate,
  projectBelongsToOrg,
  replaceScheme,
  replaceTemplate,
  schemeInUse,
  templateInUse,
} from "@/lib/development/server/contract-setup";
import { userFacing } from "@/lib/errors/user-error-pure";

export type ContractSetupResult = { ok: true; id: string } | { ok: false; error: string };

const PATHS = [
  "/development-os/contracts/setup",
  "/development-os/reservations",
];

async function authorize() {
  try {
    const ctx = await requirePermission("finance.write");
    return { ok: true as const, ctx, organizationId: await requireOrgId() };
  } catch {
    return { ok: false as const, error: "You don't have permission to change contract setup." };
  }
}

const idSchema = z.string().uuid();
const IN_USE =
  "Already used in a contract — archive it and create a new one (signed contracts keep their own copy).";

export async function saveContractTemplateAction(
  id: string | null,
  input: TemplateInput,
): Promise<ContractSetupResult> {
  return userFacing(async () => {
  const auth = await authorize();
  if (!auth.ok) return auth;
  if (id !== null && !idSchema.safeParse(id).success) return { ok: false, error: "Invalid template." };
  const v = validateTemplate(input);
  if (!v.ok) return v;
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const { organizationId, ctx } = auth;

  const res = await db.transaction(async (tx): Promise<ContractSetupResult> => {
    const [dup] = await tx
      .select({ id: contractTemplates.id })
      .from(contractTemplates)
      .where(and(eq(contractTemplates.organizationId, organizationId), eq(contractTemplates.name, v.value.name)))
      .limit(1);
    if (dup && dup.id !== id) return { ok: false, error: "A template with this name already exists." };
    if (id === null) {
      const newId = await insertTemplate(tx, organizationId, v.value, ctx.appUser?.id ?? null);
      return newId ? { ok: true, id: newId } : { ok: false, error: "A template with this name already exists." };
    }
    if (await templateInUse(tx, organizationId, id)) return { ok: false, error: IN_USE };
    const ok = await replaceTemplate(tx, organizationId, id, v.value);
    return ok ? { ok: true, id } : { ok: false, error: "Template not found." };
  });
  if (!res.ok) return res;

  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: id === null ? "devos.contract_template.create" : "devos.contract_template.update",
    entityType: "contract_template",
    entityId: res.id,
    after: v.value,
  });
  PATHS.forEach((p) => revalidatePath(p));
  return res;
});
}

export async function saveSalesSchemeAction(
  id: string | null,
  input: SchemeInput,
): Promise<ContractSetupResult> {
  return userFacing(async () => {
  const auth = await authorize();
  if (!auth.ok) return auth;
  if (id !== null && !idSchema.safeParse(id).success) return { ok: false, error: "Invalid scheme." };
  const v = validateScheme(input);
  if (!v.ok) return v;
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const { organizationId, ctx } = auth;
  if (v.value.projectId) {
    if (!idSchema.safeParse(v.value.projectId).success || !(await projectBelongsToOrg(db, organizationId, v.value.projectId))) {
      return { ok: false, error: "Project not found." };
    }
  }

  const res = await db.transaction(async (tx): Promise<ContractSetupResult> => {
    if (id === null) {
      return { ok: true, id: await insertScheme(tx, organizationId, v.value, ctx.appUser?.id ?? null) };
    }
    if (await schemeInUse(tx, organizationId, id)) return { ok: false, error: IN_USE };
    const ok = await replaceScheme(tx, organizationId, id, v.value);
    return ok ? { ok: true, id } : { ok: false, error: "Scheme not found." };
  });
  if (!res.ok) return res;

  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: id === null ? "devos.sales_scheme.create" : "devos.sales_scheme.update",
    entityType: "sales_scheme",
    entityId: res.id,
    after: v.value,
  });
  PATHS.forEach((p) => revalidatePath(p));
  return res;
});
}

/** Archive (hide from new contracts) or restore. Existing contracts are unaffected. */
export async function setContractSetupActiveAction(
  kind: "template" | "scheme",
  id: string,
  isActive: boolean,
): Promise<ContractSetupResult> {
  return userFacing(async () => {
  const auth = await authorize();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(id).success || (kind !== "template" && kind !== "scheme")) {
    return { ok: false, error: "Invalid input." };
  }
  const db = getDb();
  if (!db) return { ok: false, error: "Database is not configured." };
  const { organizationId, ctx } = auth;
  const rows =
    kind === "template"
      ? await db
          .update(contractTemplates)
          .set({ isActive: !!isActive, updatedAt: new Date() })
          .where(and(eq(contractTemplates.id, id), eq(contractTemplates.organizationId, organizationId)))
          .returning({ id: contractTemplates.id })
      : await db
          .update(salesSchemes)
          .set({ isActive: !!isActive, updatedAt: new Date() })
          .where(and(eq(salesSchemes.id, id), eq(salesSchemes.organizationId, organizationId)))
          .returning({ id: salesSchemes.id });
  if (rows.length === 0) return { ok: false, error: "Not found." };
  await recordAuditEvent({
    actorUserId: ctx.appUser?.id ?? null,
    action: `devos.${kind === "template" ? "contract_template" : "sales_scheme"}.${isActive ? "restore" : "archive"}`,
    entityType: kind === "template" ? "contract_template" : "sales_scheme",
    entityId: id,
  });
  PATHS.forEach((p) => revalidatePath(p));
  return { ok: true, id };
});
}
