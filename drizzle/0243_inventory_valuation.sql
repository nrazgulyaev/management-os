-- 0243 Dev OS inventory valuation (wave 11): perpetual weighted-average-cost ledger per
-- item per location, in USD minor units (the PO-line USD snapshot taken at the PO's FX rate).
-- Derived, rebuildable data: one row per movement leg ('out' debits the from-location, 'in'
-- credits the to-location). Nothing in the existing inventory tables is changed.
CREATE TABLE IF NOT EXISTS dev_os_inventory_valuation_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  movement_id uuid NOT NULL,
  leg text NOT NULL CHECK (leg IN ('out', 'in')),
  item_id uuid NOT NULL,
  location_id uuid NOT NULL,
  movement_date date NOT NULL,
  movement_type text NOT NULL,
  project_id uuid,
  seq integer NOT NULL,
  qty_delta numeric(14,4) NOT NULL,
  cost_minor bigint NOT NULL,
  qty_after numeric(14,4) NOT NULL,
  value_after_minor bigint NOT NULL,
  cost_source text NOT NULL,
  negative_stock boolean NOT NULL DEFAULT false,
  unpriced boolean NOT NULL DEFAULT false,
  currency text NOT NULL DEFAULT 'USD',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dev_os_inv_val_ledger_movement_leg_uidx
  ON dev_os_inventory_valuation_ledger (movement_id, leg);
CREATE INDEX IF NOT EXISTS dev_os_inv_val_ledger_item_idx
  ON dev_os_inventory_valuation_ledger (organization_id, item_id, location_id, seq);
CREATE INDEX IF NOT EXISTS dev_os_inv_val_ledger_date_idx
  ON dev_os_inventory_valuation_ledger (organization_id, movement_date);
CREATE INDEX IF NOT EXISTS dev_os_inv_val_ledger_project_idx
  ON dev_os_inventory_valuation_ledger (organization_id, project_id);
