import "server-only";

import { and, eq, desc } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { marketingLeadSources } from "@/lib/db/schema/marketing";
import { requireOrgId } from "@/features/auth/require-org";
import { visibleToOrg } from "@/lib/development/server/reference-scope";

export async function listLeadSources(opts: { activeOnly?: boolean } = {}) {
  const db = getDb();
  if (!db) return [];
  // DATA-1: platform seeds (org NULL) + the caller's own sources only.
  const visible = visibleToOrg(marketingLeadSources.organizationId, await requireOrgId());
  return db
    .select()
    .from(marketingLeadSources)
    .where(opts.activeOnly ? and(visible, eq(marketingLeadSources.isActive, true)) : visible)
    .orderBy(desc(marketingLeadSources.isActive), marketingLeadSources.displayName);
}

export async function getLeadSourceByKey(sourceKey: string) {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(marketingLeadSources)
    .where(
      and(
        eq(marketingLeadSources.sourceKey, sourceKey),
        visibleToOrg(marketingLeadSources.organizationId, await requireOrgId()),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}
