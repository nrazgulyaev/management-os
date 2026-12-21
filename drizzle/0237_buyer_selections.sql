-- 0237 Buyer selections / upgrades (wave 10): per-project selections catalog (categories with a
-- deadline, options with a USD price delta), per-unit buyer choices (draft -> submitted ->
-- approved/rejected) and "contract variations" created when a General Partner approves a priced
-- selection. A variation is only a PENDING RECORD: nothing here touches contract totals, payment
-- schedules or invoices. Money is BIGINT USD minor units (/100).

CREATE TABLE IF NOT EXISTS selection_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  -- last day (inclusive, Asia/Makassar) on which buyers may change their choice; NULL = no deadline
  deadline date,
  is_archived boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS selection_categories_org_project_idx ON selection_categories (organization_id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS selection_categories_project_name_key
  ON selection_categories (project_id, lower(name)) WHERE NOT is_archived;

CREATE TABLE IF NOT EXISTS selection_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES selection_categories(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  image_url text,
  -- upgrade price in USD minor units; 0 = included in the base price. Never negative.
  price_delta_usd_minor bigint NOT NULL DEFAULT 0 CHECK (price_delta_usd_minor >= 0),
  -- our own estimated cost of this option (USD minor), used only for the optional draft change order
  cost_estimate_usd_minor bigint CHECK (cost_estimate_usd_minor IS NULL OR cost_estimate_usd_minor >= 0),
  lead_time_days integer CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
  -- unit_types.id values this option applies to; empty = all unit types of the project
  unit_type_ids uuid[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS selection_options_category_idx ON selection_options (category_id, sort_order);
CREATE INDEX IF NOT EXISTS selection_options_org_idx ON selection_options (organization_id);

CREATE TABLE IF NOT EXISTS contract_variations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  -- nullable: the unit may not have a contract yet
  contract_group_id uuid REFERENCES contract_groups(id) ON DELETE SET NULL,
  buyer_id uuid REFERENCES buyers(id) ON DELETE SET NULL,
  source_type text NOT NULL DEFAULT 'selection',
  source_id uuid,
  title text NOT NULL,
  description text,
  price_delta_usd_minor bigint NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  -- pending_amendment: awaiting a manual contract amendment | amended: operator recorded the amendment | cancelled
  status text NOT NULL DEFAULT 'pending_amendment' CHECK (status IN ('pending_amendment','amended','cancelled')),
  change_order_id uuid REFERENCES change_orders(id) ON DELETE SET NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution_note text
);
CREATE INDEX IF NOT EXISTS contract_variations_org_status_idx ON contract_variations (organization_id, status);
CREATE INDEX IF NOT EXISTS contract_variations_villa_idx ON contract_variations (villa_id);
CREATE INDEX IF NOT EXISTS contract_variations_group_idx ON contract_variations (contract_group_id);
CREATE UNIQUE INDEX IF NOT EXISTS contract_variations_source_key
  ON contract_variations (source_type, source_id) WHERE source_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS unit_selections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES buyers(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES selection_categories(id) ON DELETE CASCADE,
  option_id uuid NOT NULL REFERENCES selection_options(id) ON DELETE RESTRICT,
  -- snapshot of the option price at the last pick/submit; what the GP approves
  price_delta_usd_minor bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text,
  variation_id uuid REFERENCES contract_variations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- one choice per category per unit
CREATE UNIQUE INDEX IF NOT EXISTS unit_selections_villa_category_key ON unit_selections (villa_id, category_id);
CREATE INDEX IF NOT EXISTS unit_selections_org_status_idx ON unit_selections (organization_id, status);
CREATE INDEX IF NOT EXISTS unit_selections_buyer_idx ON unit_selections (buyer_id);
