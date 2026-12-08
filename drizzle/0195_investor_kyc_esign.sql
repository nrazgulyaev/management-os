-- =============================================================================
-- 0195 — Investor KYC (manual review) + investor e-signature on commitments
--        (Stage 10.7 Phase 4 #3)
--
-- Buyers already have a typed-name e-signature (contract_signatures) and a KYC
-- status. INVESTORS — the AML-relevant party in capital raising — had neither.
-- This migration adds, with NO external provider (the founder registers one,
-- e.g. Privy.id, later — `method` / `provider_ref` columns are ready for it):
--
--   investors.kyc_*                     current KYC state + override audit
--   investor_kyc_submissions            one row per submission (history)
--   investor_kyc_documents              uploaded ID / address / company docs
--                                       (submission_id NULL = staged, not yet
--                                       submitted; one staged doc per kind)
--   investor_commitment_signatures      append-only typed-name signature on a
--                                       commitment / subscription agreement,
--                                       unique per (commitment, investor)
--
-- Status machine: not_started -> submitted -> approved | rejected
--                 rejected -> (new submission) submitted
-- Additive, nullable/defaulted columns only; safe to re-run.
-- =============================================================================

ALTER TABLE investors
  ADD COLUMN IF NOT EXISTS kyc_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS kyc_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS kyc_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS kyc_reviewed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS kyc_rejection_reason text,
  ADD COLUMN IF NOT EXISTS kyc_override_reason text,
  ADD COLUMN IF NOT EXISTS kyc_override_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS kyc_override_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'investors_kyc_status_check'
  ) THEN
    ALTER TABLE investors
      ADD CONSTRAINT investors_kyc_status_check
      CHECK (kyc_status IN ('not_started', 'submitted', 'approved', 'rejected'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS investor_kyc_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE RESTRICT,
  -- 'individual' | 'company' — decides which documents are required.
  entity_kind text NOT NULL DEFAULT 'individual',
  -- 'submitted' | 'approved' | 'rejected'
  status text NOT NULL DEFAULT 'submitted',
  -- 'manual' now; a provider id ('privy', ...) later.
  method text NOT NULL DEFAULT 'manual',
  provider_ref text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT investor_kyc_submissions_status_check
    CHECK (status IN ('submitted', 'approved', 'rejected'))
);
CREATE INDEX IF NOT EXISTS investor_kyc_submissions_investor_idx
  ON investor_kyc_submissions (investor_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS investor_kyc_submissions_org_idx
  ON investor_kyc_submissions (organization_id);

CREATE TABLE IF NOT EXISTS investor_kyc_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE RESTRICT,
  -- NULL while staged (uploaded, not yet submitted).
  submission_id uuid REFERENCES investor_kyc_submissions(id) ON DELETE CASCADE,
  -- 'id_document' | 'proof_of_address' | 'company_deed' | 'company_nib'
  doc_kind text NOT NULL,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS investor_kyc_documents_document_unique
  ON investor_kyc_documents (document_id);
CREATE UNIQUE INDEX IF NOT EXISTS investor_kyc_documents_staged_kind_unique
  ON investor_kyc_documents (investor_id, doc_kind) WHERE submission_id IS NULL;
CREATE INDEX IF NOT EXISTS investor_kyc_documents_investor_idx
  ON investor_kyc_documents (investor_id);
CREATE INDEX IF NOT EXISTS investor_kyc_documents_submission_idx
  ON investor_kyc_documents (submission_id);

CREATE TABLE IF NOT EXISTS investor_commitment_signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  commitment_id uuid NOT NULL REFERENCES capital_commitments(id) ON DELETE RESTRICT,
  investor_id uuid NOT NULL REFERENCES investors(id) ON DELETE RESTRICT,
  investor_code text NOT NULL,
  signer_name text NOT NULL,
  signer_email text,
  -- 'typed_name' now; a provider method ('privy', ...) later.
  method text NOT NULL DEFAULT 'typed_name',
  provider_ref text,
  consent_text text NOT NULL,
  -- SHA-256 hex of the canonical agreement payload.
  agreement_hash text NOT NULL,
  -- The exact canonical payload that was hashed (evidence / re-verification).
  agreement_payload jsonb NOT NULL,
  ip_address text,
  user_agent text,
  signed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS investor_commitment_signatures_commitment_investor_unique
  ON investor_commitment_signatures (commitment_id, investor_id);
CREATE INDEX IF NOT EXISTS investor_commitment_signatures_investor_idx
  ON investor_commitment_signatures (investor_id);
CREATE INDEX IF NOT EXISTS investor_commitment_signatures_org_idx
  ON investor_commitment_signatures (organization_id);
