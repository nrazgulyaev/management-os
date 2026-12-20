import "server-only";

import { cache } from "react";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { orgSubscriptions } from "@/lib/db/schema/subscriptions";
import { DUNNING_SUSPEND_DAY } from "@/lib/billing/lifecycle-pure";

const DAY_MS = 86_400_000;

export interface OrgPastDue {
  pastDueSince: Date;
  suspendOn: Date;
  /** True when a Stripe customer exists, so the customer portal can open. */
  hasStripeCustomer: boolean;
}

/**
 * Wave 7 — is this org's subscription past due because a payment failed?
 * Null for healthy / comp / no-subscription orgs. Request-cached; scoped by org.
 */
export const getOrgPastDue = cache(
  async (organizationId: string): Promise<OrgPastDue | null> => {
    const db = getDb();
    if (!db) return null;
    const [sub] = await db
      .select({
        status: orgSubscriptions.status,
        isInternalComp: orgSubscriptions.isInternalComp,
        pastDueSince: orgSubscriptions.pastDueSince,
        stripeCustomerId: orgSubscriptions.stripeCustomerId,
      })
      .from(orgSubscriptions)
      .where(and(eq(orgSubscriptions.organizationId, organizationId)))
      .orderBy(desc(orgSubscriptions.createdAt))
      .limit(1);
    if (!sub || sub.isInternalComp || sub.status !== "grace" || !sub.pastDueSince) return null;
    return {
      pastDueSince: sub.pastDueSince,
      suspendOn: new Date(sub.pastDueSince.getTime() + DUNNING_SUSPEND_DAY * DAY_MS),
      hasStripeCustomer: Boolean(sub.stripeCustomerId),
    };
  },
);
