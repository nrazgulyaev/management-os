-- Per-company reference codes (Development OS setup for a second company).
--
-- Before: dev_cost_categories.category_code, asset_types.type_key and
-- dev_bank_accounts.account_code were UNIQUE across ALL companies. The demo
-- company already owns 'LAND', 'CONSTRUCTION', 'villa', ... so a new company
-- (ARCONIQUE_CONSTRUCTION) could not create the standard categories or a
-- 'villa' asset type at all, and the villa-create path picked up the demo
-- company's 'villa' type for real villas.
--
-- Now each code is unique WITHIN a company. Idempotent.

ALTER TABLE public.dev_cost_categories
  DROP CONSTRAINT IF EXISTS dev_cost_categories_category_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS dev_cost_categories_org_code_key
  ON public.dev_cost_categories (organization_id, category_code);

ALTER TABLE public.dev_bank_accounts
  DROP CONSTRAINT IF EXISTS dev_bank_accounts_account_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS dev_bank_accounts_org_code_key
  ON public.dev_bank_accounts (organization_id, account_code);

ALTER TABLE public.asset_types
  DROP CONSTRAINT IF EXISTS asset_types_type_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS asset_types_org_type_key_key
  ON public.asset_types (organization_id, type_key);

-- Villas that point at ANOTHER company's asset type get their own company's
-- copy of that type (created from the foreign row if missing), then are
-- repointed. Prod on 2026-12-11: 1 ARCONIQUE_MANAGEMENT villa -> demo 'villa'.
INSERT INTO public.asset_types (
  organization_id, type_key, display_name, description, asset_category,
  default_attributes_schema, is_saleable, is_rentable, is_revenue_generating,
  display_order, icon_key, is_active, notes
)
SELECT DISTINCT ON (p.organization_id, at.type_key)
  p.organization_id, at.type_key, at.display_name, at.description,
  at.asset_category, at.default_attributes_schema, at.is_saleable,
  at.is_rentable, at.is_revenue_generating, at.display_order, at.icon_key,
  at.is_active, at.notes
FROM public.villas v
JOIN public.projects p ON p.id = v.project_id
JOIN public.asset_types at ON at.id = v.asset_type_id
WHERE p.organization_id IS NOT NULL
  AND at.organization_id IS DISTINCT FROM p.organization_id
ON CONFLICT (organization_id, type_key) DO NOTHING;

UPDATE public.villas v
   SET asset_type_id = own.id
  FROM public.projects p, public.asset_types foreign_t, public.asset_types own
 WHERE p.id = v.project_id
   AND foreign_t.id = v.asset_type_id
   AND foreign_t.organization_id IS DISTINCT FROM p.organization_id
   AND own.organization_id = p.organization_id
   AND own.type_key = foreign_t.type_key;
