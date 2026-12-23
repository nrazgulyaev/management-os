-- 0255: the company's own booking site.
--   1. One site per company: address, texts, contact, which villas it lists, search engines.
--   2. Coupons.
--   3. Personal offers: one villa, dates and price behind a link.
--   4. A hold remembers the coupon or offer that set its price.
-- Additive. Nothing is public until a company switches the booking site on.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_booking_sites (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  title text NOT NULL,
  -- {"en": "...", "ru": "...", "id": "..."}
  intro jsonb NOT NULL DEFAULT '{}'::jsonb,
  default_language text NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ru', 'id')),
  contact_email text,
  contact_phone text,
  contact_whatsapp text,
  indexing boolean NOT NULL DEFAULT false,
  villa_ids uuid[] NOT NULL DEFAULT '{}',
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS booking_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  percent integer CHECK (percent BETWEEN 1 AND 99),
  amount_minor bigint CHECK (amount_minor > 0),
  currency text,
  -- When the code can be used (the day of booking), both ends included.
  valid_from date,
  valid_until date,
  -- Which nights it covers: all of them must lie inside, both ends included.
  stay_from date,
  stay_to date,
  min_nights integer NOT NULL DEFAULT 1 CHECK (min_nights >= 1),
  -- Empty = every villa on the site.
  villa_ids uuid[] NOT NULL DEFAULT '{}',
  max_uses integer CHECK (max_uses > 0),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'percent' AND percent IS NOT NULL) OR (kind = 'fixed' AND amount_minor IS NOT NULL AND currency IS NOT NULL)),
  UNIQUE (organization_id, code)
);

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS booking_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  check_in date NOT NULL,
  check_out date NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  currency text NOT NULL,
  -- The last day (Bali) the link works.
  expires_on date NOT NULL,
  token_hash text NOT NULL UNIQUE,
  revoked_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS booking_offers_org_idx ON booking_offers (organization_id, created_at DESC);

-- 4 ---------------------------------------------------------------------------
ALTER TABLE direct_booking_holds ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES booking_coupons(id) ON DELETE SET NULL;
ALTER TABLE direct_booking_holds ADD COLUMN IF NOT EXISTS offer_id uuid REFERENCES booking_offers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS direct_booking_holds_coupon_idx ON direct_booking_holds (coupon_id) WHERE coupon_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS direct_booking_holds_offer_idx ON direct_booking_holds (offer_id) WHERE offer_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_booking_sites', 'booking_coupons', 'booking_offers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
