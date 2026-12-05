-- =============================================================================
-- 0188 · DATA-1 — make the 4 statutory Indonesian tax types platform seeds.
--
-- tax_types.organization_id is NULLABLE (0072: "Reference / shared tables").
-- DATA-1 introduced one rule for every shared reference table:
--   organization_id IS NULL  → platform seed, visible to every org,
--                              editable only by a super admin;
--   organization_id = <org>  → that org's own row.
--
-- The 4 statutory rows were seeded on 2026-06-17 with organization_id =
-- ARCONIQUE_DEFAULT, so under the new read scope every other org would lose
-- PPN / PPh 23 / lease tax / CIT from its pickers. This flips exactly those
-- 4 keys to NULL (platform-wide). Org-created tax types are not touched.
--
-- The other shared tables (holiday_calendar 40, marketing_lead_sources 14,
-- qa_qc_categories 11 rows) are already NULL — intentionally left as
-- platform seeds, not backfilled to one org.
--
-- Idempotent: re-running updates 0 rows.
-- =============================================================================

BEGIN;

UPDATE tax_types
   SET organization_id = NULL,
       updated_at = now()
 WHERE type_key IN (
         'ppn_indonesia',
         'pph23_withholding',
         'lease_tax_bali',
         'corporate_income_tax'
       )
   AND organization_id IS NOT NULL;

COMMIT;
