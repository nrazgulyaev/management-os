-- =============================================================================
-- 0240 — Shared identity-document capability (Wave 11 / A)
--
-- ONE private, audited store for ID / KYC documents captured on client
-- surfaces: buyer portal, investor portal (reuses the investor KYC review
-- states — rows here mirror them), and the guest online check-in. No external
-- KYC vendor: `method`/provider seam lives in app code. Files live in a
-- PRIVATE storage bucket and are only ever viewed via short-lived signed URLs
-- issued to staff (each view is audited).
--
--   identity_documents        one row per (subject, slot) while not purged
--   org_identity_retention    per-org retention days + purge job input
--
-- Idempotent: safe to re-run.
-- =============================================================================

CREATE TABLE IF NOT EXISTS identity_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  -- 'buyer' (buyers.id) | 'investor' (investors.id) | 'guest' (bookings.id)
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  -- buyer/investor: 0 = ID, 1 = company deed. guest: adult index 0..29.
  slot integer NOT NULL DEFAULT 0,
  doc_type text NOT NULL,
  country text,
  expiry_date date,
  -- Masked display only ("•••• 1234"); the full number is never stored.
  number_masked text,
  storage_bucket text NOT NULL,
  storage_path text NOT NULL,
  file_name text,
  mime_type text,
  size_bytes integer,
  -- uploaded (not yet submitted) | submitted | verified | rejected | expired | purged
  status text NOT NULL DEFAULT 'uploaded',
  submitted_at timestamptz,
  reviewed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_reason text,
  -- investor flow: the documents row staged by the investor KYC core.
  source_document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  uploaded_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  purged_at timestamptz,
  purge_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'identity_documents_subject_check') THEN
    ALTER TABLE identity_documents ADD CONSTRAINT identity_documents_subject_check
      CHECK (subject_type IN ('buyer', 'investor', 'guest'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'identity_documents_status_check') THEN
    ALTER TABLE identity_documents ADD CONSTRAINT identity_documents_status_check
      CHECK (status IN ('uploaded', 'submitted', 'verified', 'rejected', 'expired', 'purged'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'identity_documents_doc_type_check') THEN
    ALTER TABLE identity_documents ADD CONSTRAINT identity_documents_doc_type_check
      CHECK (doc_type IN ('passport', 'ktp', 'kitas', 'driver_licence', 'company_deed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'identity_documents_slot_check') THEN
    ALTER TABLE identity_documents ADD CONSTRAINT identity_documents_slot_check
      CHECK (slot >= 0 AND slot < 30);
  END IF;
END $$;

-- One live document per (subject, slot); a replacement purges the old row first.
CREATE UNIQUE INDEX IF NOT EXISTS identity_documents_live_slot_unique
  ON identity_documents (organization_id, subject_type, subject_id, slot)
  WHERE status <> 'purged';
CREATE INDEX IF NOT EXISTS identity_documents_subject_idx
  ON identity_documents (organization_id, subject_type, subject_id);
CREATE INDEX IF NOT EXISTS identity_documents_status_idx
  ON identity_documents (organization_id, status);

CREATE TABLE IF NOT EXISTS org_identity_retention (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  -- Guests: days AFTER CHECKOUT the ID is deleted.
  guest_retention_days integer NOT NULL DEFAULT 30,
  -- Buyers / investors: NULL = keep until account closure (manual purge).
  buyer_retention_days integer,
  investor_retention_days integer,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_identity_retention_guest_check CHECK (guest_retention_days BETWEEN 1 AND 3650),
  CONSTRAINT org_identity_retention_buyer_check CHECK (buyer_retention_days IS NULL OR buyer_retention_days BETWEEN 1 AND 3650),
  CONSTRAINT org_identity_retention_investor_check CHECK (investor_retention_days IS NULL OR investor_retention_days BETWEEN 1 AND 3650)
);
