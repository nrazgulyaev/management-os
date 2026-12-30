-- 0290: rental pools, our fee as a share of net income, owners who pay their own tax.
--   1. A pool: villas of one kind in one complex that share income and guest costs equally.
--   2. Which villas are in it, and from what day to what day.
--   3. A cost that belongs to a pool.
--   4. What our percentage is taken from: all income (as before) or net income.
--   5. The owner's written word that they pay the tax themselves.
-- Additive. No statement changes until somebody creates a pool or changes the settings.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS villa_pools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  name text NOT NULL,
  -- Per villa. Six villas with 2 have 12 cleanings a week between them.
  cleanings_per_week numeric(4, 1) NOT NULL DEFAULT 2 CHECK (cleanings_per_week >= 0),
  -- NULL = cleanings above that are not charged to the pool by themselves.
  extra_cleaning_minor bigint CHECK (extra_cleaning_minor > 0),
  currency text NOT NULL DEFAULT 'IDR' CHECK (currency ~ '^[A-Z]{3}$'),
  archived_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS villa_pools_org_idx ON villa_pools (organization_id);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS villa_pool_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  pool_id uuid NOT NULL REFERENCES villa_pools(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  from_date date NOT NULL,
  -- The last day in the pool; NULL = still in it.
  to_date date CHECK (to_date >= from_date),
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A villa is in one pool at a time, or its income would be shared out twice.
  CONSTRAINT villa_pool_members_one_pool EXCLUDE USING gist (villa_id WITH =, daterange(from_date, to_date, '[]') WITH &&)
);
CREATE INDEX IF NOT EXISTS villa_pool_members_pool_idx ON villa_pool_members (pool_id);

-- 3 ---------------------------------------------------------------------------
ALTER TABLE expense_lines ADD COLUMN IF NOT EXISTS villa_pool_id uuid REFERENCES villa_pools(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS expense_lines_villa_pool_idx ON expense_lines (villa_pool_id, expense_date) WHERE villa_pool_id IS NOT NULL;
ALTER TABLE expense_lines DROP CONSTRAINT IF EXISTS expense_lines_allocation_scope_check;
ALTER TABLE expense_lines ADD CONSTRAINT expense_lines_allocation_scope_check
  CHECK (allocation_scope IN ('villa', 'project_pool', 'company', 'booking', 'owner_direct', 'rental_pool'));
ALTER TABLE expense_lines DROP CONSTRAINT IF EXISTS expense_lines_rental_pool_check;
ALTER TABLE expense_lines ADD CONSTRAINT expense_lines_rental_pool_check
  CHECK ((allocation_scope = 'rental_pool') = (villa_pool_id IS NOT NULL) AND (villa_pool_id IS NULL OR villa_id IS NULL));

-- 4 ---------------------------------------------------------------------------
ALTER TABLE org_statement_settings ADD COLUMN IF NOT EXISTS mgmt_base text NOT NULL DEFAULT 'gross' CHECK (mgmt_base IN ('gross', 'net'));

-- 5 ---------------------------------------------------------------------------
ALTER TABLE owner_tax_terms ADD COLUMN IF NOT EXISTS self_pay_confirmed_on date;
-- Where that word is kept: a contract clause, a letter, an email.
ALTER TABLE owner_tax_terms ADD COLUMN IF NOT EXISTS self_pay_proof text;

-- Read by the server only: row level security is on and no policy is given.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['villa_pools', 'villa_pool_members'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
