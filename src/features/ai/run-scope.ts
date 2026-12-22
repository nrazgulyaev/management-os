import "server-only";

/**
 * Which AI runs a company may see. A run without a stamp belongs to the org of
 * the person who started it; a run with neither (a platform job) is nobody's
 * and is not listed to tenants.
 */

import type { SQL } from "drizzle-orm";
import { aiAssistantRuns } from "@/lib/db/schema/ai";
import { ownedRow, orgOfUser } from "@/lib/tenancy/row-owner";

export const aiRunOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    aiAssistantRuns.organizationId,
    organizationId,
    orgOfUser(aiAssistantRuns.createdBy),
  );
