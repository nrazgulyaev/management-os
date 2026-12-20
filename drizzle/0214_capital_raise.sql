-- Dev OS wave 5: capital-raise pipeline + funding-gap view.
--
-- capital_raise_targets: one row per project (raise target in USD minor units).
-- capital_raise_prospects: soft-circles (prospective or existing investors) moving
--   contacted -> interested -> soft_circled -> committed -> declined. Converting a
--   prospect creates a real capital_commitments row (existing creation path) and
--   links it back via commitment_id / converted_at.
-- capital_raise_activity: append-only activity log per prospect.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.capital_raise_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  target_usd_minor bigint NOT NULL CHECK (target_usd_minor >= 0),
  target_close_date date,
  notes text,
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, project_id)
);

CREATE TABLE IF NOT EXISTS public.capital_raise_prospects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  investor_id uuid REFERENCES public.investors(id) ON DELETE SET NULL,
  prospect_name text NOT NULL CHECK (length(btrim(prospect_name)) BETWEEN 1 AND 200),
  contact_email text,
  contact_phone text,
  amount_usd_minor bigint NOT NULL CHECK (amount_usd_minor > 0),
  probability_pct integer NOT NULL DEFAULT 25 CHECK (probability_pct BETWEEN 0 AND 100),
  stage text NOT NULL DEFAULT 'contacted'
    CHECK (stage IN ('contacted','interested','soft_circled','committed','declined')),
  expected_close_date date,
  owner_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  notes text,
  commitment_id uuid REFERENCES public.capital_commitments(id) ON DELETE SET NULL,
  converted_at timestamptz,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS capital_raise_prospects_project_idx
  ON public.capital_raise_prospects (organization_id, project_id, stage);

CREATE TABLE IF NOT EXISTS public.capital_raise_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  prospect_id uuid NOT NULL REFERENCES public.capital_raise_prospects(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('created','stage_changed','amount_changed','note','converted','edited')),
  body text,
  actor_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS capital_raise_activity_prospect_idx
  ON public.capital_raise_activity (prospect_id, created_at DESC);
