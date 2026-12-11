"use server";

/**
 * Make / unmake a COMPANY administrator (the `super_admin` role key inside one
 * organisation). Since #367 that role alone is only org-admin power — platform
 * power additionally needs the PLATFORM_ADMIN/SUPPORT_EMAILS allowlist — so a
 * company admin may safely promote a teammate of the SAME company.
 *
 * Guards: caller must hold `roles.assign` (= company admin); target must be in
 * the caller's active company (IDOR); the company can never lose its last
 * active administrator. Audited.
 */

import { revalidatePath } from "next/cache";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb } from "@/lib/db/client";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { auditEvents } from "@/lib/db/schema/audit";
import { requirePermission } from "@/features/auth/permissions";
import { getCurrentAppUser } from "@/features/auth/current-user";

const schema = z.object({
  userId: z.string().uuid(),
  makeAdmin: z.boolean(),
});

export type CompanyAdminResult = { ok: true } | { ok: false; error: string };

export async function setCompanyAdminAction(
  input: z.input<typeof schema>,
): Promise<CompanyAdminResult> {
  await requirePermission("roles.assign");
  const me = await getCurrentAppUser();
  if (!me) return { ok: false, error: "Not signed in." };
  const orgId = me.organizationId;
  if (!orgId) return { ok: false, error: "No company context available." };

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const { userId, makeAdmin } = parsed.data;

  const db = requireDb();
  const target = await db
    .select({ id: appUsers.id, email: appUsers.email, status: appUsers.status })
    .from(appUsers)
    .where(and(eq(appUsers.id, userId), eq(appUsers.organizationId, orgId)))
    .limit(1)
    .then((r) => r[0]);
  if (!target) return { ok: false, error: "User not found." };

  if (makeAdmin) {
    if (target.status !== "active") {
      return { ok: false, error: "Only active team members can be made administrators." };
    }
    await db.execute(
      sql`SELECT public.assign_user_role(${userId}::uuid, 'super_admin'::text, NULL::text, NULL::uuid)`,
    );
  } else {
    const otherAdmins = await db
      .selectDistinct({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .innerJoin(appUsers, eq(appUsers.id, userRoles.userId))
      .where(
        and(
          eq(roles.key, "super_admin"),
          eq(appUsers.organizationId, orgId),
          eq(appUsers.status, "active"),
          ne(appUsers.id, userId),
        ),
      );
    if (otherAdmins.length === 0) {
      return {
        ok: false,
        error: "A company must keep at least one administrator. Make someone else an administrator first.",
      };
    }
    const adminRole = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.key, "super_admin"))
      .limit(1)
      .then((r) => r[0]);
    if (adminRole) {
      await db
        .delete(userRoles)
        .where(and(eq(userRoles.userId, userId), eq(userRoles.roleId, adminRole.id)));
    }
  }

  await db.insert(auditEvents).values({
    actorUserId: me.id,
    action: makeAdmin ? "team.company_admin.granted" : "team.company_admin.revoked",
    entityType: "app_user",
    entityId: userId,
    after: { company_admin: makeAdmin },
    metadata: { target_email: target.email },
  });

  revalidatePath("/dashboard/settings/team");
  revalidatePath(`/dashboard/settings/team/${userId}`);
  return { ok: true };
}
