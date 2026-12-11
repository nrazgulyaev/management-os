-- Stage 5 — the original "Arconique" organisation (code ARCONIQUE_DEFAULT)
-- holds only demo data for both products. It becomes the sales demo company
-- "Arconique DEMO". The code is unchanged (referenced by seeds/scripts); only
-- the display name changes. Read-only demo logins are created by
-- `npm run demo:provision-logins` (see scripts/provision-demo-logins.ts).
UPDATE public.organizations
   SET name = 'Arconique DEMO', updated_at = now()
 WHERE organization_code = 'ARCONIQUE_DEFAULT'
   AND name <> 'Arconique DEMO';
