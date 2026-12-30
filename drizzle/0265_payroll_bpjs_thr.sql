-- 0265: BPJS per person, the holiday allowance (THR) and amounts changed by hand.
--   1. Which BPJS programmes each person is in, and which holiday their THR is paid for.
--   2. The lowest wage BPJS Kesehatan is counted from, and holiday dates.
--   3. A THR payment is a run of its own, and a posted month can be opened again.
--   4. Amounts typed over the calculated ones, kept per person and month.
-- Additive. The one replaced index stays at least as strict for salary months: one posted
-- month per company, ignoring months that were opened again. Posted amounts do not change.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
ALTER TABLE staff ADD COLUMN IF NOT EXISTS bpjs_health boolean NOT NULL DEFAULT true;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS bpjs_work boolean NOT NULL DEFAULT true;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS bpjs_pension boolean NOT NULL DEFAULT true;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS thr_holiday text
  CHECK (thr_holiday IN ('idul_fitri', 'nyepi', 'natal', 'waisak', 'imlek'));

-- 2 ---------------------------------------------------------------------------
-- 0 = no lowest wage. By law it is the minimum wage of the regency (UMK).
ALTER TABLE org_payroll_settings ADD COLUMN IF NOT EXISTS kesehatan_floor_minor bigint NOT NULL DEFAULT 0;
-- {"nyepi-2027": "2027-03-08"}: dates the company entered itself.
ALTER TABLE org_payroll_settings ADD COLUMN IF NOT EXISTS thr_dates jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3 ---------------------------------------------------------------------------
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'salary' CHECK (kind IN ('salary', 'thr'));
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS holiday text;
DROP INDEX IF EXISTS payroll_runs_org_period_unique;
CREATE UNIQUE INDEX payroll_runs_org_period_unique
  ON payroll_runs (organization_id, period_month, kind, coalesce(holiday, '')) WHERE status <> 'voided';

ALTER TABLE payroll_payslips ADD COLUMN IF NOT EXISTS edited_fields text[] NOT NULL DEFAULT '{}';
ALTER TABLE payroll_payslips ADD COLUMN IF NOT EXISTS note text;

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payroll_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  -- '2027-03' for a salary month, 'nyepi-2027' for a holiday allowance.
  period_key text NOT NULL,
  -- {"gross": "490000000"}: minor units; a field that is not here stays calculated.
  amounts jsonb NOT NULL DEFAULT '{}'::jsonb,
  note text,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, staff_id, period_key)
);

-- Pay is read by the server only: row level security is on and no policy is given.
ALTER TABLE payroll_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE payroll_edits FORCE ROW LEVEL SECURITY;
