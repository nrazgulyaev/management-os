import "server-only";

import { eq, isNull, or, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * DATA-1 — shared reference tables (tax_types, holiday_calendar,
 * marketing_lead_sources, qa_qc_categories, unit_types, late_fee_rules)
 * carry a NULLABLE organization_id since migration 0072:
 *
 *   organization_id IS NULL  → platform seed row: every org sees it,
 *                              only a super admin may change it.
 *   organization_id = <org>  → that org's own row: only that org sees
 *                              and changes it.
 */
export function visibleToOrg(column: PgColumn, organizationId: string): SQL {
  return or(isNull(column), eq(column, organizationId)) as SQL;
}

export function editableByOrg(
  column: PgColumn,
  organizationId: string,
  isSuperAdmin: boolean,
): SQL {
  return isSuperAdmin ? visibleToOrg(column, organizationId) : eq(column, organizationId);
}
