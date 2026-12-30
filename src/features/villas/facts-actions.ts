"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";
import { recordAuditEvent } from "@/features/audit/services";
import { getCurrentAppUser } from "@/features/auth/current-user";
import { canManageEntity } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { saveAc } from "./ac";
import { readAc, readArea, type AcCount, type AcKind } from "./ac-pure";

const schema = z.array(z.object({ id: z.string().uuid(), area: z.string().max(12), ac: z.record(z.string(), z.string().max(6)) })).min(1).max(200);

/** Area and air conditioners of several villas at once. */
export async function saveVillaFactsAction(input: z.infer<typeof schema>): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await canManageEntity("villa"))) return { ok: false, error: "You cannot change villas." };
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false, error: "Check the numbers." };
  const organizationId = await requireOrgId();
  const db = requireDb();
  const ids = p.data.map((v) => v.id);
  const known = await db.select({ id: villas.id, code: villas.unitCode }).from(villas).innerJoin(projects, eq(projects.id, villas.projectId)).where(and(inArray(villas.id, ids), eq(projects.organizationId, organizationId)));
  const codes = new Map(known.map((v) => [v.id, v.code]));
  const rows: { id: string; area: string | null; units: AcCount[] }[] = [];
  for (const v of p.data) {
    const code = codes.get(v.id);
    if (!code) return { ok: false, error: "Villa not found." };
    const area = readArea(v.area);
    if (area === undefined) return { ok: false, error: `${code}: enter the area in square metres, for example 185 or 185.5.` };
    const ac = readAc(v.ac as Partial<Record<AcKind, string>>);
    if (!ac.ok) return { ok: false, error: `${code}. ${ac.error}` };
    rows.push({ id: v.id, area, units: ac.units });
  }
  const me = await getCurrentAppUser();
  await db.transaction(async (tx) => {
    for (const r of rows) {
      await tx.update(villas).set({ builtAreaSqm: r.area, updatedAt: new Date() }).where(eq(villas.id, r.id));
      await saveAc(tx, organizationId, r.id, r.units);
      await recordAuditEvent({ organizationId, actorUserId: me?.id ?? null, action: "villa.facts", entityType: "villa", entityId: r.id, after: { builtAreaSqm: r.area, airConditioners: r.units } }, { tx });
    }
  });
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}
