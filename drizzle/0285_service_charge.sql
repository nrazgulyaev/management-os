-- 0285: the service charge of a complex and the monthly bill of each villa.
--   1. Settings: what is in the charge, how each cost is split, prices of units.
--   2. Meters of common areas and the office; laundry by weight; corrections.
--   3. Issued bills. A bill keeps its own copy of every figure.
--   4. Which expenses a bill has already charged, so that no statement deducts them again.
-- Additive: no existing row changes. Statements stay as they are until a bill is issued.
-- RLS has no policy on purpose: only the server reads these tables.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_charge_settings (
  project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency ~ '^[A-Z]{3}$'),
  -- Full cleanings with linen that every villa has in the charge.
  cleanings_per_week numeric(4, 2) NOT NULL DEFAULT 2 CHECK (cleanings_per_week BETWEEN 0 AND 14),
  -- NULL = nobody has set the price yet: extra cleanings are shown and not charged.
  extra_cleaning_minor bigint CHECK (extra_cleaning_minor >= 0),
  laundry_by text NOT NULL DEFAULT 'supplier' CHECK (laundry_by IN ('own', 'supplier')),
  laundry_name text CHECK (char_length(laundry_name) <= 80),
  laundry_kg_minor bigint CHECK (laundry_kg_minor > 0),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_charge_settings_org_idx ON service_charge_settings (organization_id);

-- A villa without a row pays for every month.
CREATE TABLE IF NOT EXISTS service_charge_villas (
  villa_id uuid PRIMARY KEY REFERENCES villas(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  from_date date,
  to_date date,
  CHECK (to_date >= from_date)
);

CREATE TABLE IF NOT EXISTS service_charge_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  -- staff = what the person cost in the month's payroll; costs = shared expenses of the complex;
  -- meter = common or office meters; fixed = a sum for the complex; per_villa, per_ac = a price.
  source text NOT NULL CHECK (source IN ('staff', 'costs', 'meter', 'fixed', 'per_villa', 'per_ac')),
  staff_id uuid REFERENCES staff(id) ON DELETE RESTRICT,
  -- Kinds of expense; empty = every shared expense that no other item takes.
  expense_types text[] NOT NULL DEFAULT '{}',
  meter_utility text CHECK (meter_utility IN ('electricity', 'water', 'gas')),
  meter_serves text CHECK (meter_serves IN ('common', 'office')),
  amount_minor bigint CHECK (amount_minor > 0),
  split text NOT NULL DEFAULT 'area' CHECK (split IN ('area', 'equal')),
  -- How much of the cost this complex carries: a guard can serve two.
  share_percent numeric(6, 3) NOT NULL DEFAULT 100 CHECK (share_percent > 0 AND share_percent <= 100),
  every_months smallint NOT NULL DEFAULT 1 CHECK (every_months BETWEEN 1 AND 24),
  first_month date CHECK (extract(day FROM first_month) = 1),
  -- included = every villa pays; extra = only the villas that ordered it; off = nobody.
  charge text NOT NULL DEFAULT 'included' CHECK (charge IN ('included', 'extra', 'off')),
  extra_villa_ids uuid[] NOT NULL DEFAULT '{}',
  sort integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source = 'staff') = (staff_id IS NOT NULL)),
  CHECK ((source = 'meter') = (meter_utility IS NOT NULL AND meter_serves IS NOT NULL)),
  CHECK (charge = 'off' OR source IN ('staff', 'costs', 'meter') OR amount_minor IS NOT NULL),
  CHECK (charge <> 'extra' OR source IN ('per_villa', 'per_ac')),
  CHECK (every_months = 1 OR first_month IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS service_charge_items_project_idx ON service_charge_items (organization_id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS service_charge_items_staff_uidx ON service_charge_items (project_id, staff_id) WHERE archived_at IS NULL AND staff_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS service_charge_items_meter_uidx ON service_charge_items (project_id, meter_utility, meter_serves) WHERE archived_at IS NULL AND source = 'meter';

-- The price of a unit, in force from a month until the next row.
CREATE TABLE IF NOT EXISTS service_charge_prices (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  utility text NOT NULL CHECK (utility IN ('electricity', 'water', 'gas')),
  from_month date NOT NULL CHECK (extract(day FROM from_month) = 1),
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, utility, from_month)
);

-- 2 ---------------------------------------------------------------------------
-- A meter of the complex that belongs to no villa: common areas unless it says office.
ALTER TABLE utility_accounts ADD COLUMN IF NOT EXISTS serves text NOT NULL DEFAULT 'common' CHECK (serves IN ('common', 'office'));

CREATE TABLE IF NOT EXISTS villa_laundry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  washed_on date NOT NULL,
  kg numeric(7, 2) NOT NULL CHECK (kg > 0),
  -- true = linen of the cleanings that are in the charge; false = beyond them.
  in_base boolean NOT NULL DEFAULT true,
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  receipt text CHECK (char_length(receipt) <= 80),
  voided_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS villa_laundry_villa_idx ON villa_laundry (villa_id, washed_on);
CREATE INDEX IF NOT EXISTS villa_laundry_org_idx ON villa_laundry (organization_id, washed_on);

CREATE TABLE IF NOT EXISTS service_charge_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  -- Plus = the owner pays more, minus = less.
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  voided_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_charge_corrections_villa_idx ON service_charge_corrections (villa_id, month);

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_charge_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  month date NOT NULL CHECK (extract(day FROM month) = 1),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_minor bigint NOT NULL,
  issued_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  cancelled_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS service_charge_runs_month_uidx ON service_charge_runs (project_id, month) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS service_charge_runs_org_idx ON service_charge_runs (organization_id, month);

CREATE TABLE IF NOT EXISTS service_charge_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  run_id uuid NOT NULL REFERENCES service_charge_runs(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE RESTRICT,
  area_sqm numeric(10, 2),
  -- The villa's part of what is split by area, in percent.
  area_percent numeric(7, 4),
  cleanings_included integer NOT NULL,
  cleanings_done integer NOT NULL,
  service_minor bigint NOT NULL,
  utilities_minor bigint NOT NULL,
  extras_minor bigint NOT NULL,
  UNIQUE (run_id, villa_id)
);
CREATE INDEX IF NOT EXISTS service_charge_bills_villa_idx ON service_charge_bills (villa_id);

CREATE TABLE IF NOT EXISTS service_charge_bill_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES service_charge_bills(id) ON DELETE CASCADE,
  sort integer NOT NULL,
  section text NOT NULL CHECK (section IN ('service', 'utility', 'extra')),
  -- The kind it gets in the owner's statement: service_charge, electricity, laundry and so on.
  category text NOT NULL,
  name text NOT NULL,
  -- How the amount came out, in words.
  detail text,
  amount_minor bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS service_charge_bill_lines_bill_idx ON service_charge_bill_lines (bill_id, sort);

-- 4 ---------------------------------------------------------------------------
-- One salary can be charged in two complexes, so an expense may appear under two runs.
CREATE TABLE IF NOT EXISTS service_charge_run_expenses (
  run_id uuid NOT NULL REFERENCES service_charge_runs(id) ON DELETE CASCADE,
  expense_line_id uuid NOT NULL REFERENCES expense_lines(id) ON DELETE RESTRICT,
  charged_minor bigint NOT NULL,
  PRIMARY KEY (run_id, expense_line_id)
);
CREATE INDEX IF NOT EXISTS service_charge_run_expenses_line_idx ON service_charge_run_expenses (expense_line_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_charge_settings', 'service_charge_villas', 'service_charge_items', 'service_charge_prices', 'villa_laundry',
                           'service_charge_corrections', 'service_charge_runs', 'service_charge_bills', 'service_charge_bill_lines', 'service_charge_run_expenses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
