-- 0257: local accommodation taxes and guest registration, prepared and switched off.
--   1. Levies a company configures itself. No rate is seeded anywhere.
--   2. Who confirmed the rules before the tool was switched on, and which guest fields are collected.
--   3. Guest registration fields on booking guests; document numbers are stored encrypted.
-- Additive. Nothing changes a booking, a price or an owner statement.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stay_tax_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  calc text NOT NULL CHECK (calc IN ('percent', 'per_night', 'per_person', 'per_person_night')),
  percent numeric(9, 6) CHECK (percent > 0 AND percent <= 100),
  amount_minor bigint CHECK (amount_minor > 0),
  currency text,
  -- What a percent is taken from.
  base text NOT NULL DEFAULT 'accommodation' CHECK (base IN ('accommodation', 'accommodation_fees')),
  included boolean NOT NULL,
  count_children boolean NOT NULL DEFAULT true,
  valid_from date NOT NULL,
  valid_to date,
  -- NULL = every villa of the company.
  villa_ids uuid[],
  archived_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((calc = 'percent' AND percent IS NOT NULL) OR (calc <> 'percent' AND amount_minor IS NOT NULL AND currency IS NOT NULL)),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS stay_tax_rules_org_idx ON stay_tax_rules (organization_id);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_stay_tax (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  confirmed_by_name text,
  confirmed_on date,
  confirmed_by_user uuid REFERENCES app_users(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  -- Which date puts a stay into a month.
  period_by text NOT NULL DEFAULT 'check_out' CHECK (period_by IN ('check_in', 'check_out')),
  required_fields text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3 ---------------------------------------------------------------------------
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS date_of_birth date;
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS id_number_encrypted text;
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS arrival_date date;
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS departure_date date;
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS registered_at timestamptz;
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS registered_by uuid REFERENCES app_users(id) ON DELETE SET NULL;
-- Set when the retention job removed the document number and the date of birth.
ALTER TABLE booking_guests ADD COLUMN IF NOT EXISTS registration_purged_at timestamptz;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stay_tax_rules', 'org_stay_tax'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
