"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requirePermission } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { createDamageReportAction } from "@/features/operations/actions";
import { tellManagers } from "@/features/operations/cleaning-plan";
import { getDb } from "@/lib/db/client";
import { projects, villas } from "@/lib/db/schema/projects";

const reportSchema = z.object({
  villaId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  reason: z.string().max(80),
  text: z.string().max(1000),
  urgent: z.boolean(),
});

/** Something is wrong on site. Who pays is for the office to decide, so the report charges nobody yet. */
export async function reportFromSiteAction(input: z.input<typeof reportSchema>): Promise<{ ok: boolean }> {
  const ctx = await requirePermission("operations.write");
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { ok: false };
  const { villaId, taskId, reason, text, urgent } = parsed.data;
  const said = [reason, text.trim()].filter(Boolean).join(". ");
  if (said.length < 2) return { ok: false };

  const form = new FormData();
  form.set("title", said.slice(0, 120));
  form.set("description", said);
  form.set("severity", urgent ? "p1" : "p2");
  form.set("ownerChargeable", "false");
  if (villaId) form.set("villaId", villaId);
  if (taskId) form.set("taskId", taskId);
  if (!(await createDamageReportAction(null, form)).ok) return { ok: false };

  const organizationId = await requireOrgId();
  const [villa] = villaId
    ? await getDb()!
        .select({ code: villas.unitCode })
        .from(villas)
        .innerJoin(projects, eq(projects.id, villas.projectId))
        .where(and(eq(villas.id, villaId), eq(projects.organizationId, organizationId)))
    : [];
  await tellManagers({
    organizationId,
    taskId,
    key: `report:${ctx.appUser?.id}:${Date.now()}`,
    title: `${villa?.code ?? "Common area"}: ${urgent ? "urgent problem" : "problem"} reported`,
    body: `${ctx.appUser?.fullName ?? "Staff"}. ${said}`,
    href: "/dashboard/operations/damage-reports",
  });
  return { ok: true };
}
