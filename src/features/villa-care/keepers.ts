import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type { DbExecutor } from "@/features/availability/occupancy";
import { appUsers, roles, userRoles } from "@/lib/db/schema/identity";
import { operationTasks } from "@/lib/db/schema/operations";

/** Pools, gardens and common areas have their own person on the team; the one with the least planned work gets the visit. */
export async function groundskeepers(tx: DbExecutor, organizationId: string): Promise<{ id: string; name: string; load: number }[]> {
  return tx
    .select({
      id: appUsers.id,
      name: appUsers.fullName,
      load: sql<number>`(select count(*)::int from ${operationTasks} t where t.assigned_to = ${appUsers.id} and t.status in ('open', 'scheduled'))`,
    })
    .from(appUsers)
    .innerJoin(userRoles, eq(userRoles.userId, appUsers.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(appUsers.organizationId, organizationId), eq(appUsers.status, "active"), eq(roles.key, "groundskeeper")))
    .groupBy(appUsers.id)
    .orderBy(appUsers.fullName, appUsers.id);
}
