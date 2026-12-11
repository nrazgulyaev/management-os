import "server-only";

import { cache } from "react";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema/saas";
import { orgSubscriptions } from "@/lib/db/schema/subscriptions";
import { deriveBillingAccess, type BillingAccess } from "./access-pure";

/** Billing access of an organisation (request-cached). Null = unknown (no DB). */
export const getOrgBillingAccess = cache(
  async (organizationId: string): Promise<(BillingAccess & { orgName: string }) | null> => {
    const db = getDb();
    if (!db) return null;
    const [org] = await db
      .select({ name: organizations.name, createdAt: organizations.createdAt })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) return null;
    const [sub] = await db
      .select({
        status: orgSubscriptions.status,
        isInternalComp: orgSubscriptions.isInternalComp,
        trialEndsAt: orgSubscriptions.trialEndsAt,
        currentPeriodEndsAt: orgSubscriptions.currentPeriodEndsAt,
        gracePeriodEndsAt: orgSubscriptions.gracePeriodEndsAt,
      })
      .from(orgSubscriptions)
      .where(eq(orgSubscriptions.organizationId, organizationId))
      .orderBy(desc(orgSubscriptions.createdAt))
      .limit(1);
    return { ...deriveBillingAccess(sub ?? null, org.createdAt), orgName: org.name };
  },
);
