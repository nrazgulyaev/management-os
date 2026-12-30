-- 0300: agreements with villa owners, air conditioners per villa, who signs for our company.
--   1. Air conditioners by kind. No row for a villa = nobody has counted them yet.
--   2. Our company as a party: registration number and the person who signs.
--   3. Agreements: draft, sent to the owner, confirmed. The terms are frozen when sent.
-- Additive. Existing owners, villas and fees do not change until an agreement is confirmed.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS villa_ac_units (
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('split', 'multi_split', 'cassette', 'ducted')),
  units smallint NOT NULL CHECK (units BETWEEN 1 AND 200),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (villa_id, kind)
);
CREATE INDEX IF NOT EXISTS villa_ac_units_org_idx ON villa_ac_units (organization_id);

-- 2 ---------------------------------------------------------------------------
ALTER TABLE org_invoice_settings ADD COLUMN IF NOT EXISTS registration_number text;
ALTER TABLE org_invoice_settings ADD COLUMN IF NOT EXISTS signatory_name text;
ALTER TABLE org_invoice_settings ADD COLUMN IF NOT EXISTS signatory_title text;

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owner_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
  number text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'confirmed')),
  starts_on date NOT NULL,
  -- NULL = runs until one side ends it.
  ends_on date CHECK (ends_on >= starts_on),
  notice_days smallint CHECK (notice_days BETWEEN 0 AND 730),
  -- Our fee as a fraction of the owner's net income, the same shape as owner_commission_rates.
  fee_pct numeric(6, 4) NOT NULL CHECK (fee_pct BETWEEN 0 AND 1),
  -- NULL = not agreed; the stay policy of the villa stays as it is.
  free_nights smallint CHECK (free_nights BETWEEN 0 AND 366),
  included text,
  special text,
  document_id uuid REFERENCES documents(id) ON DELETE RESTRICT,
  document_sha256 text,
  -- What the owner reads: parties, villas and terms as they were when sent, and their hash.
  terms jsonb,
  terms_hash text,
  sent_at timestamptz,
  sent_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  -- cabinet = the owner confirmed it signed in; paper = we recorded a signed copy.
  confirmed_via text CHECK (confirmed_via IN ('cabinet', 'paper')),
  confirmed_name text,
  confirmed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  signed_on date,
  confirmed_ip text,
  confirmed_user_agent text,
  terminated_on date,
  termination_reason text,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, number),
  CHECK (status = 'draft' OR (terms IS NOT NULL AND terms_hash IS NOT NULL)),
  CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL AND confirmed_via IS NOT NULL AND confirmed_name IS NOT NULL)),
  CHECK (terminated_on IS NULL OR status = 'confirmed')
);
CREATE INDEX IF NOT EXISTS owner_agreements_owner_idx ON owner_agreements (owner_id, status);

CREATE TABLE IF NOT EXISTS owner_agreement_villas (
  agreement_id uuid NOT NULL REFERENCES owner_agreements(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE RESTRICT,
  PRIMARY KEY (agreement_id, villa_id)
);
CREATE INDEX IF NOT EXISTS owner_agreement_villas_villa_idx ON owner_agreement_villas (villa_id);

-- Read by the server only: row level security is on and no policy is given.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['villa_ac_units', 'owner_agreements', 'owner_agreement_villas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
