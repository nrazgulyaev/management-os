-- 0262: how we work with each owner, taxes owed and paid, expenses from a sheet.
--   1. Owner terms: who the owner is for tax purposes and how the villa is held.
--   2. Taxes the company sets for one owner. No rate is seeded anywhere.
--   3. Taxes to pay and the payments made against them.
--   4. Google Sheets that expenses are read from, and a key that stops double entry.
-- Additive. Existing statements, payouts and expenses do not change: a statement gets
-- an extra tax line only after somebody adds a tax for its owner.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owner_tax_terms (
  owner_id uuid PRIMARY KEY REFERENCES owners(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- NULL anywhere below = nobody has asked the owner yet.
  origin text CHECK (origin IN ('local', 'foreign')),
  tax_resident boolean,
  holding text CHECK (holding IN ('personal', 'local_company', 'foreign_owned_company', 'company_abroad')),
  company_name text,
  has_npwp boolean,
  -- Encrypted; only the last four digits are readable.
  npwp_encrypted text,
  npwp_last4 text,
  tax_paid_by text CHECK (tax_paid_by IN ('owner', 'company')),
  notes text,
  -- The adviser who confirmed the scheme.
  confirmed_by_name text,
  confirmed_on date,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((confirmed_by_name IS NULL) = (confirmed_on IS NULL)),
  CHECK (npwp_encrypted IS NULL OR has_npwp)
);
CREATE INDEX IF NOT EXISTS owner_tax_terms_org_idx ON owner_tax_terms (organization_id);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owner_tax_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  name text NOT NULL,
  percent numeric(6, 3) NOT NULL CHECK (percent > 0 AND percent <= 100),
  -- gross = all income of the month; net = income after platform fees, costs, taxes and our fee.
  base text NOT NULL CHECK (base IN ('gross', 'net')),
  -- company = held back on the statement and paid by us; owner = the owner pays, we only remind.
  paid_by text NOT NULL CHECK (paid_by IN ('company', 'owner')),
  -- First month the tax applies to, and the last one if it has ended.
  from_month date NOT NULL CHECK (extract(day FROM from_month) = 1),
  to_month date CHECK (to_month >= from_month AND extract(day FROM to_month) = 1),
  -- Day of the following month it has to be paid by.
  due_day smallint CHECK (due_day BETWEEN 1 AND 31),
  archived_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS owner_tax_rules_owner_idx ON owner_tax_rules (organization_id, owner_id);

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tax_dues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- No owner = our company's own tax.
  owner_id uuid REFERENCES owners(id) ON DELETE RESTRICT,
  villa_id uuid REFERENCES villas(id) ON DELETE SET NULL,
  name text NOT NULL,
  period_month date NOT NULL CHECK (extract(day FROM period_month) = 1),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  due_on date,
  paid_by text NOT NULL DEFAULT 'company' CHECK (paid_by IN ('company', 'owner')),
  -- Set when the amount comes from an owner statement: owner, villa, month and line.
  source_key text,
  note text,
  cancelled_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tax_dues_org_month_idx ON tax_dues (organization_id, period_month);
CREATE INDEX IF NOT EXISTS tax_dues_owner_idx ON tax_dues (owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS tax_dues_source_uniq ON tax_dues (organization_id, source_key) WHERE source_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS tax_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  due_id uuid NOT NULL REFERENCES tax_dues(id) ON DELETE RESTRICT,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  paid_on date NOT NULL,
  -- Receipt number of the tax office.
  reference text,
  voided_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tax_payments_due_idx ON tax_payments (due_id);
CREATE INDEX IF NOT EXISTS tax_payments_org_idx ON tax_payments (organization_id, paid_on);

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expense_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  sheet_id text NOT NULL,
  gid text NOT NULL,
  -- Columns, currency and what to do with rows without a villa, as chosen last time.
  settings jsonb NOT NULL,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, sheet_id, gid)
);

ALTER TABLE expense_lines ADD COLUMN IF NOT EXISTS expense_sheet_id uuid REFERENCES expense_sheets(id) ON DELETE SET NULL;
-- Company and a hash of the row as written in the sheet: the same row is never entered twice.
ALTER TABLE expense_lines ADD COLUMN IF NOT EXISTS import_key text;
CREATE UNIQUE INDEX IF NOT EXISTS expense_lines_import_key_uniq ON expense_lines (import_key) WHERE import_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS expense_lines_sheet_idx ON expense_lines (expense_sheet_id) WHERE expense_sheet_id IS NOT NULL;

-- Tax details are read by the server only: row level security is on and no policy is given.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['owner_tax_terms', 'owner_tax_rules', 'tax_dues', 'tax_payments', 'expense_sheets'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
