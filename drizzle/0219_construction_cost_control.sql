-- Construction cost control (Wave 6):
--   * subcontractor progress claims against a commitment (dev_commitments_ledger),
--     each approved claim becomes a payable dev_invoice carrying the retention
--     withheld; payments go through the existing invoice -> transaction path
--   * per-commitment retention release log
--   * change orders -> revised budget (adjustment lines in dev_budget_lines)
--     and revised commitment value
--   * manual cost-to-complete overrides per project + category
-- Additive and idempotent; money is BIGINT minor units.

-- Commitments: default retention % + approved variations already folded into amounts.
ALTER TABLE dev_commitments_ledger
  ADD COLUMN IF NOT EXISTS retention_percent numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS variations_original_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS variations_usd_minor bigint NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE dev_commitments_ledger ADD CONSTRAINT dev_commitments_ledger_retention_pct_check
    CHECK (retention_percent >= 0 AND retention_percent <= 50);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Budget lines: 'original' (user budget, versioned/superseded) vs 'change_order' adjustments.
ALTER TABLE dev_budget_lines
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'original',
  ADD COLUMN IF NOT EXISTS change_order_id uuid;

DO $$ BEGIN
  ALTER TABLE dev_budget_lines ADD CONSTRAINT dev_budget_lines_source_check
    CHECK (source IN ('original', 'change_order'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- One adjustment line per change order -> approving twice can never double-count.
CREATE UNIQUE INDEX IF NOT EXISTS dev_budget_lines_change_order_uniq
  ON dev_budget_lines (change_order_id) WHERE change_order_id IS NOT NULL;

-- Change orders: where the cost lands once approved.
ALTER TABLE change_orders
  ADD COLUMN IF NOT EXISTS budget_category_id uuid,
  ADD COLUMN IF NOT EXISTS linked_commitment_id uuid,
  ADD COLUMN IF NOT EXISTS budget_applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS budget_reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS budget_applied_usd_minor bigint,
  ADD COLUMN IF NOT EXISTS budget_applied_commitment_minor bigint,
  ADD COLUMN IF NOT EXISTS budget_line_id uuid;

-- Subcontractor progress claims.
CREATE TABLE IF NOT EXISTS dev_subcontract_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  commitment_id uuid NOT NULL REFERENCES dev_commitments_ledger(id) ON DELETE RESTRICT,
  claim_number integer NOT NULL,
  vendor_id uuid,
  period_start date,
  period_end date,
  description text,
  currency text NOT NULL,
  -- gross value of work claimed THIS period, commitment currency minor units
  claim_amount_minor bigint NOT NULL,
  -- cumulative claimed to date incl. this claim (for display / % complete)
  cumulative_claimed_minor bigint NOT NULL,
  contract_value_minor bigint NOT NULL,
  percent_complete_bps integer NOT NULL DEFAULT 0,
  retention_percent numeric(5,2) NOT NULL DEFAULT 0,
  retention_minor bigint NOT NULL DEFAULT 0,
  net_payable_minor bigint NOT NULL,
  -- USD snapshot at the commitment's FX rate (so claimed vs committed compare)
  claim_amount_usd_minor bigint NOT NULL,
  fx_rate_at_commit numeric(20,8) NOT NULL,
  status text NOT NULL DEFAULT 'draft',
  invoice_id uuid,
  rejection_reason text,
  submitted_at timestamptz,
  approved_at timestamptz,
  approved_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dev_subcontract_claims_status_check
    CHECK (status IN ('draft','submitted','approved','rejected','void')),
  CONSTRAINT dev_subcontract_claims_amount_check
    CHECK (claim_amount_minor > 0 AND retention_minor >= 0 AND retention_minor <= claim_amount_minor
           AND net_payable_minor = claim_amount_minor - retention_minor),
  CONSTRAINT dev_subcontract_claims_number_uniq UNIQUE (commitment_id, claim_number)
);
CREATE INDEX IF NOT EXISTS dev_subcontract_claims_org_project_idx
  ON dev_subcontract_claims (organization_id, project_id);
CREATE INDEX IF NOT EXISTS dev_subcontract_claims_invoice_idx
  ON dev_subcontract_claims (invoice_id) WHERE invoice_id IS NOT NULL;

-- Retention release log (the money itself moves via the invoices it releases on).
CREATE TABLE IF NOT EXISTS dev_retention_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  commitment_id uuid NOT NULL REFERENCES dev_commitments_ledger(id) ON DELETE RESTRICT,
  release_type text NOT NULL,
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  note text NOT NULL,
  allocations jsonb NOT NULL DEFAULT '[]'::jsonb,
  released_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dev_retention_releases_type_check
    CHECK (release_type IN ('practical_completion','end_of_defects','partial','other')),
  CONSTRAINT dev_retention_releases_amount_check CHECK (amount_minor > 0)
);
CREATE INDEX IF NOT EXISTS dev_retention_releases_commitment_idx
  ON dev_retention_releases (organization_id, commitment_id);

-- Manual cost-to-complete override per project + category.
CREATE TABLE IF NOT EXISTS dev_cost_forecast_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES dev_cost_categories(id) ON DELETE CASCADE,
  cost_to_complete_usd_minor bigint NOT NULL,
  note text NOT NULL,
  set_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dev_cost_forecast_overrides_amount_check CHECK (cost_to_complete_usd_minor >= 0),
  CONSTRAINT dev_cost_forecast_overrides_uniq UNIQUE (project_id, category_id)
);
