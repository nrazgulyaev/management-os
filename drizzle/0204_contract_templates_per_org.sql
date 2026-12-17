-- Contract templates + sales schemes belong to a company.
--
-- Before: contract_templates had no organization_id (name UNIQUE across all
-- companies) and sales_schemes only an optional project_id, so anything one
-- company created would show up in every company's "Convert to contract"
-- dropdowns. Both tables are empty in prod (2026-12-14); the backfill below
-- only matters for dev/test databases seeded from drizzle/seed.
-- Idempotent.

ALTER TABLE public.contract_templates
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE;
ALTER TABLE public.sales_schemes
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE;

-- Backfill: the company that used it in a contract, else the project's
-- company, else the oldest company.
UPDATE public.contract_templates t
   SET organization_id = g.organization_id
  FROM (SELECT DISTINCT ON (template_id) template_id, organization_id
          FROM public.contract_groups ORDER BY template_id, created_at) g
 WHERE t.organization_id IS NULL AND g.template_id = t.id;

UPDATE public.sales_schemes s
   SET organization_id = p.organization_id
  FROM public.projects p
 WHERE s.organization_id IS NULL AND p.id = s.project_id;

UPDATE public.sales_schemes s
   SET organization_id = g.organization_id
  FROM (SELECT DISTINCT ON (sales_scheme_id) sales_scheme_id, organization_id
          FROM public.contract_groups WHERE sales_scheme_id IS NOT NULL
         ORDER BY sales_scheme_id, created_at) g
 WHERE s.organization_id IS NULL AND g.sales_scheme_id = s.id;

UPDATE public.contract_templates
   SET organization_id = (SELECT id FROM public.organizations ORDER BY created_at LIMIT 1)
 WHERE organization_id IS NULL;
UPDATE public.sales_schemes
   SET organization_id = (SELECT id FROM public.organizations ORDER BY created_at LIMIT 1)
 WHERE organization_id IS NULL;

ALTER TABLE public.contract_templates ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE public.sales_schemes ALTER COLUMN organization_id SET NOT NULL;

ALTER TABLE public.contract_templates DROP CONSTRAINT IF EXISTS contract_templates_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS contract_templates_org_name_key
  ON public.contract_templates (organization_id, name);
CREATE INDEX IF NOT EXISTS sales_schemes_org_idx
  ON public.sales_schemes (organization_id);
