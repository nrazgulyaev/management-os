-- 0254: online payment of direct bookings.
--   1. Switches for wave 4, all off.
--   2. How a company charges a guest: in full or a deposit, how long the link lives.
--   3. A deposit remembers its payment, the charged rupiah and the exchange rate.
--   4. Refunds: through the payment provider or by hand, one row per refund.
-- Additive. No guest can pay online until a company switches it on and connects its account.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS online_payments boolean NOT NULL DEFAULT false;
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS booking_site boolean NOT NULL DEFAULT false;
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS payout_matching boolean NOT NULL DEFAULT false;
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS stay_tax boolean NOT NULL DEFAULT false;

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_booking_payments (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  charge_mode text NOT NULL DEFAULT 'full' CHECK (charge_mode IN ('full', 'deposit')),
  deposit_percent integer NOT NULL DEFAULT 30 CHECK (deposit_percent BETWEEN 1 AND 100),
  payment_window_minutes integer NOT NULL DEFAULT 60 CHECK (payment_window_minutes BETWEEN 30 AND 1440),
  -- Rupiah for one dollar, typed by the company. NULL = the daily rate.
  usd_to_idr numeric(14, 4) CHECK (usd_to_idr > 0),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3 ---------------------------------------------------------------------------
-- amount_minor / currency stay the booking's money. What the guest is charged is here.
ALTER TABLE direct_booking_deposits ADD COLUMN IF NOT EXISTS payment_intent_id uuid REFERENCES payment_intents(id) ON DELETE SET NULL;
ALTER TABLE direct_booking_deposits ADD COLUMN IF NOT EXISTS charge_currency text;
ALTER TABLE direct_booking_deposits ADD COLUMN IF NOT EXISTS charge_amount_minor bigint;
ALTER TABLE direct_booking_deposits ADD COLUMN IF NOT EXISTS charge_fx_rate numeric(18, 6);
-- Money arrived but the booking could not be made: a person decides.
ALTER TABLE direct_booking_deposits ADD COLUMN IF NOT EXISTS attention text;
ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS linked_deposit_id uuid REFERENCES direct_booking_deposits(id) ON DELETE SET NULL;
ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS external_payment_id text;
ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE payment_intents ADD COLUMN IF NOT EXISTS payment_channel text;
CREATE INDEX IF NOT EXISTS payment_intents_deposit_idx ON payment_intents (linked_deposit_id) WHERE linked_deposit_id IS NOT NULL;
-- One received payment = one row on the booking, whatever is repeated.
CREATE UNIQUE INDEX IF NOT EXISTS booking_payments_xendit_unique
  ON booking_payments (organization_id, provider_payment_id) WHERE provider = 'xendit';

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deposit_id uuid NOT NULL REFERENCES direct_booking_deposits(id) ON DELETE RESTRICT,
  payment_intent_id uuid REFERENCES payment_intents(id) ON DELETE SET NULL,
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  -- The booking's money, and what goes back to the guest.
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL,
  charge_amount_minor bigint NOT NULL CHECK (charge_amount_minor > 0),
  charge_currency text NOT NULL,
  method text NOT NULL CHECK (method IN ('provider', 'manual')),
  -- by_hand = the provider cannot return it, a person sends the money and says so.
  status text NOT NULL CHECK (status IN ('sending', 'processing', 'by_hand', 'succeeded', 'failed')),
  external_refund_id text,
  reason text NOT NULL,
  error text,
  proof_note text,
  requested_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  completed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS payment_refunds_org_idx ON payment_refunds (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_refunds_deposit_idx ON payment_refunds (deposit_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_booking_payments', 'payment_refunds'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
