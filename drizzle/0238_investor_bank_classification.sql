-- Wave 10 D — investor payout bank-account change requests (GP approval +
-- cooling-off) and investor classification data. Idempotent.

CREATE TABLE IF NOT EXISTS investor_bank_account_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE RESTRICT,
  holder_name text NOT NULL,
  bank_name text NOT NULL,
  -- AES-256-GCM blob (security-baseline crypto); never stored in plaintext.
  account_number_enc text NOT NULL,
  account_last4 text NOT NULL,
  swift_code text,
  currency text NOT NULL,
  country text NOT NULL,
  -- pending | approved | rejected | cancelled
  status text NOT NULL DEFAULT 'pending',
  submitted_by_app_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_by_app_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  -- approved_at + cooling-off; the account may not receive a payout before this.
  usable_from timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT investor_bank_req_status_chk CHECK (status IN ('pending','approved','rejected','cancelled'))
);

CREATE INDEX IF NOT EXISTS investor_bank_req_investor_idx
  ON investor_bank_account_requests (organization_id, investor_id, status);
-- At most one open request per investor.
CREATE UNIQUE INDEX IF NOT EXISTS investor_bank_req_one_pending
  ON investor_bank_account_requests (investor_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS investor_classifications (
  investor_id uuid PRIMARY KEY REFERENCES investors(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  -- individual | company
  investor_kind text NOT NULL DEFAULT 'individual',
  -- resident | non_resident (for Indonesian tax purposes)
  residency_status text NOT NULL DEFAULT 'non_resident',
  tax_residency_country text,
  -- none | accredited | professional
  accreditation text NOT NULL DEFAULT 'none',
  accreditation_evidence text,
  is_pep boolean NOT NULL DEFAULT false,
  pep_note text,
  source_of_funds text,
  updated_by_app_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT investor_class_kind_chk CHECK (investor_kind IN ('individual','company')),
  CONSTRAINT investor_class_res_chk CHECK (residency_status IN ('resident','non_resident')),
  CONSTRAINT investor_class_acc_chk CHECK (accreditation IN ('none','accredited','professional'))
);
CREATE INDEX IF NOT EXISTS investor_class_org_idx ON investor_classifications (organization_id);
