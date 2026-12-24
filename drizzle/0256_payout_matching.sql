-- 0256: reconciliation of platform payouts (switch org_work_tools.payout_matching, off).
--   1. A company's choices: tolerance, when a payout counts as late, column mapping per platform.
--   2. Uploaded reports, the payouts inside them and their lines.
--   3. Bookings a person said the platform will not pay.
-- Additive. Nothing here posts into finance or changes a booking or a statement.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payout_matching_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  -- Allowed difference per currency, in minor units. Missing = zero.
  tolerance jsonb NOT NULL DEFAULT '{}'::jsonb,
  late_after_days integer NOT NULL DEFAULT 14 CHECK (late_after_days BETWEEN 0 AND 180),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payout_column_maps (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform text NOT NULL,
  mapping jsonb NOT NULL,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, platform)
);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payout_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform text NOT NULL,
  file_name text NOT NULL,
  content_hash text NOT NULL,
  lines_added integer NOT NULL DEFAULT 0,
  lines_repeated integer NOT NULL DEFAULT 0,
  rows_skipped integer NOT NULL DEFAULT 0,
  uploaded_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payout_reports_content_unique ON payout_reports (organization_id, platform, content_hash);

CREATE TABLE IF NOT EXISTS platform_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform text NOT NULL,
  -- The platform's reference, else the payout date, else "no reference".
  payout_key text NOT NULL,
  currency text NOT NULL,
  reference text,
  paid_on date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_payouts_key_unique ON platform_payouts (organization_id, platform, payout_key, currency);

CREATE TABLE IF NOT EXISTS platform_payout_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  payout_id uuid NOT NULL REFERENCES platform_payouts(id) ON DELETE CASCADE,
  report_id uuid NOT NULL REFERENCES payout_reports(id) ON DELETE CASCADE,
  platform text NOT NULL,
  -- What makes a repeated line the same line.
  line_key text NOT NULL,
  row_no integer NOT NULL,
  code text NOT NULL DEFAULT '',
  kind_label text,
  listing text,
  check_in date,
  check_out date,
  amount_minor bigint NOT NULL,
  gross_minor bigint,
  commission_minor bigint,
  tax_minor bigint,
  currency text NOT NULL,
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  linked_by_person boolean NOT NULL DEFAULT false,
  suggested_booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'unmatched' CHECK (status IN ('matched', 'difference', 'unmatched')),
  reasons text[] NOT NULL DEFAULT '{}',
  expected_minor bigint,
  difference_minor bigint,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('ok', 'open', 'accepted', 'ignored')),
  note text,
  decided_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  -- The row as uploaded. Emptied after a retention period (it can hold a guest's name).
  raw jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_payout_lines_key_unique ON platform_payout_lines (organization_id, platform, line_key);
CREATE INDEX IF NOT EXISTS platform_payout_lines_payout_idx ON platform_payout_lines (payout_id);
CREATE INDEX IF NOT EXISTS platform_payout_lines_booking_idx ON platform_payout_lines (organization_id, booking_id);
CREATE INDEX IF NOT EXISTS platform_payout_lines_report_idx ON platform_payout_lines (report_id);
CREATE INDEX IF NOT EXISTS platform_payout_lines_raw_idx ON platform_payout_lines (created_at) WHERE raw IS NOT NULL;

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payout_expected_waivers (
  booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reason text NOT NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payout_matching_settings', 'payout_column_maps', 'payout_reports', 'platform_payouts', 'platform_payout_lines', 'payout_expected_waivers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
