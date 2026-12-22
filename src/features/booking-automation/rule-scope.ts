import "server-only";

import { and, isNull, or, type SQL } from "drizzle-orm";
import { bookingAutomationRules as rules } from "@/lib/db/schema/integrations";
import {
  orgOfProject,
  orgOfUser,
  orgOfVilla,
  ownedRow,
} from "@/lib/tenancy/row-owner";

/** A company's own rule. Unstamped rules follow their project, villa or assignee. */
export const automationRuleOwnedByOrg = (organizationId: string): SQL =>
  ownedRow(
    rules.organizationId,
    organizationId,
    orgOfProject(rules.projectId),
    orgOfVilla(rules.villaId),
    orgOfUser(rules.assignedTo),
  );

/**
 * Own rules plus the platform default rules (no company, no project, villa or
 * assignee; installed by the database seed). Defaults are read-only to tenants:
 * edits go through automationRuleOwnedByOrg.
 */
export const automationRuleAppliesToOrg = (organizationId: string): SQL =>
  or(
    automationRuleOwnedByOrg(organizationId),
    and(
      // tenancy-allow: platform default rules from the seed
      isNull(rules.organizationId),
      isNull(rules.projectId),
      isNull(rules.villaId),
      isNull(rules.assignedTo),
    ),
  )!;
