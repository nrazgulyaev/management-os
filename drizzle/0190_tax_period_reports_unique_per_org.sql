-- =============================================================================
-- 0190 · Tax period reports are unique PER ORGANIZATION.
--
-- 0164's identity was (tax_type_id, period_start, period_end, direction) —
-- no organization. Tax types are shared platform-wide (all 4 active types in
-- prod have organization_id NULL), so the first org to generate e.g. the
-- May-2027 PPN output report would own that slot for the whole platform:
-- every other org's generator hit the existing row and skipped it as
-- "belongs to another organization", or failed on the unique index.
--
-- Found while moving the monthly tax-report cron off the signed-in-user
-- server action so it runs per organization (PLAT-1 follow-up).
--
-- Prod 2026-12-06 (read-only): tax_period_reports has 0 rows — no data to
-- reconcile. Idempotent.
-- =============================================================================

DROP INDEX IF EXISTS tax_period_reports_type_period_direction_unique;

CREATE UNIQUE INDEX IF NOT EXISTS tax_period_reports_org_type_period_direction_unique
  ON tax_period_reports (organization_id, tax_type_id, period_start, period_end,
                         COALESCE(vat_direction, 'all'));
