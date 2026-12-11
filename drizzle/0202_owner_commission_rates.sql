-- Effective-dated owner commission.
--
-- Before: "Edit commission" overwrote owners.commission_pct, so a new rate
-- silently re-priced every statement, including past periods that were
-- (re)generated afterwards. The effective date only went to the audit log.
--
-- Now each change is a row with effective_from; the statement engine uses the
-- rate in effect on the FIRST DAY of the statement period. owners.commission_pct
-- stays as the legacy/"current" value and the fallback when no row exists.

CREATE TABLE IF NOT EXISTS public.owner_commission_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.owners(id) ON DELETE CASCADE,
  -- FRACTION in [0,1] (0.2000 = 20%), same shape as owners.commission_pct.
  commission_pct numeric(6,4) NOT NULL CHECK (commission_pct >= 0 AND commission_pct <= 1),
  effective_from date NOT NULL,
  reason text,
  created_by_app_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT owner_commission_rates_owner_date_key UNIQUE (owner_id, effective_from)
);

CREATE INDEX IF NOT EXISTS owner_commission_rates_lookup_idx
  ON public.owner_commission_rates (owner_id, effective_from DESC);
CREATE INDEX IF NOT EXISTS owner_commission_rates_org_idx
  ON public.owner_commission_rates (organization_id);

-- Carry existing explicit rates forward as "always in effect" so nothing
-- changes for owners whose commission was set before this migration.
INSERT INTO public.owner_commission_rates (organization_id, owner_id, commission_pct, effective_from, reason)
SELECT o.organization_id, o.id, o.commission_pct, DATE '2000-01-01', 'Backfill: rate set before effective dating (mig 0202)'
  FROM public.owners o
 WHERE o.commission_pct IS NOT NULL
   AND o.organization_id IS NOT NULL
ON CONFLICT (owner_id, effective_from) DO NOTHING;

-- Statement settings defaults = the monthly cron's config: revenue from
-- bookings, tax 11% / reserve 3% / management fee as formulas of gross.
-- (Only affects rows created later without explicit values; no org in prod
-- has a settings row today, and the app-side fallback changes the same way.)
ALTER TABLE public.org_statement_settings ALTER COLUMN revenue_source SET DEFAULT 'bookings';
ALTER TABLE public.org_statement_settings ALTER COLUMN tax_mode SET DEFAULT 'formula';
ALTER TABLE public.org_statement_settings ALTER COLUMN reserve_mode SET DEFAULT 'formula';
ALTER TABLE public.org_statement_settings ALTER COLUMN mgmt_mode SET DEFAULT 'formula';
