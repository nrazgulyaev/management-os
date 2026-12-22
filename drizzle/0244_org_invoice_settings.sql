-- 0244 Invoice issuer details, one row per organization: who the seller is on a buyer invoice and
-- where the money goes. No row / empty field = nothing is printed (never a placeholder), and an
-- invoice cannot be sent without a legal name and bank account. Server-only table: RLS is enabled
-- with no policy, so the anon/auth keys cannot read bank details.
CREATE TABLE IF NOT EXISTS org_invoice_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  legal_name text,
  address text,
  tax_id text,
  billing_email text,
  billing_phone text,
  bank_name text,
  bank_account_name text,
  bank_account_number text,
  bank_swift text,
  payment_note text,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS org_invoice_settings_org_uidx ON org_invoice_settings (organization_id);
ALTER TABLE org_invoice_settings ENABLE ROW LEVEL SECURITY;
