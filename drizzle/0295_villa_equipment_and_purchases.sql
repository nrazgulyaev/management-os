-- 0295: what every villa must have, supplier prices side by side, and a purchase
-- that shows who asked, approved, ordered, received and paid, and who bears the cost.
-- Additive. Existing requests and orders stay as they are: with pays NULL nothing is
-- posted to expenses until somebody records the payment and says who bears it.
SET LOCAL lock_timeout = '5s';

-- 1. The list every villa is compared with ------------------------------------
CREATE TABLE IF NOT EXISTS villa_equipment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  -- quantity is for one villa, one bedroom, one bathroom or one guest (two per bedroom).
  per text NOT NULL CHECK (per IN ('villa', 'bedroom', 'bathroom', 'guest')),
  quantity numeric NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, item_id)
);

-- 2. What suppliers ask for an item. Old prices are kept, the newest one counts. --
CREATE TABLE IF NOT EXISTS supplier_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  delivery_days smallint CHECK (delivery_days >= 0),
  note text,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_prices_item_idx ON supplier_prices (organization_id, item_id, supplier_id, created_at DESC);

-- 3. Purchases above this sum need a yes from somebody other than the buyer. -----
CREATE TABLE IF NOT EXISTS purchase_limits (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. The path of one purchase ---------------------------------------------------
-- pays: owner = owners of the villas that get the goods; shared = all owners of the
-- complex; company = we do; store = nobody yet, billed when the thing is used.
ALTER TABLE purchase_requests
  ADD COLUMN IF NOT EXISTS pays text CHECK (pays IN ('owner', 'shared', 'company', 'store')),
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

-- [{"villaId": "...", "quantity": 2}], never more than the line; what is left goes to the store.
ALTER TABLE purchase_request_lines ADD COLUMN IF NOT EXISTS villa_split jsonb;
ALTER TABLE purchase_order_lines ADD COLUMN IF NOT EXISTS villa_split jsonb;

ALTER TABLE purchase_orders
  ADD COLUMN IF NOT EXISTS pays text CHECK (pays IN ('owner', 'shared', 'company', 'store')),
  -- What was approved for these lines; ordering for more needs a new yes.
  ADD COLUMN IF NOT EXISTS approved_minor bigint,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_on date,
  ADD COLUMN IF NOT EXISTS paid_minor bigint CHECK (paid_minor > 0),
  ADD COLUMN IF NOT EXISTS paid_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pay_method text,
  ADD COLUMN IF NOT EXISTS receipt_path text,
  ADD COLUMN IF NOT EXISTS receipt_name text;

ALTER TABLE expense_lines ADD COLUMN IF NOT EXISTS purchase_order_id uuid REFERENCES purchase_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS expense_lines_purchase_order_idx ON expense_lines (purchase_order_id) WHERE purchase_order_id IS NOT NULL;

-- Read by the server only: row level security is on and no policy is given.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['villa_equipment', 'supplier_prices', 'purchase_limits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
