-- Migration 0230 (wave 9 A) — two investor-side changes. Idempotent.
--
-- 1) Generalise the e-sign envelope ceremony (0224) beyond buyer contracts so it
--    can sign an investor subscription / capital-commitment document.
--    subject_type = 'contract_group' (buyer, default) | 'investor_commitment'.
--    For investor envelopes contract_group_id is NULL, subject_id = the
--    capital_commitments.id and investor_id = the signing investor.
--    Still an electronic signature with audit evidence, NOT a PSrE signature.
--
-- 2) Capital-call receipt -> wallet credit: a received wire now creates one
--    capital_drawdowns row (status received) per credited commitment, tagged
--    with the allocation it came from. The unique index makes the credit
--    exactly-once per (allocation, commitment) even under double clicks.

ALTER TABLE esign_envelopes ADD COLUMN IF NOT EXISTS subject_type text NOT NULL DEFAULT 'contract_group';
ALTER TABLE esign_envelopes ADD COLUMN IF NOT EXISTS subject_id uuid;
ALTER TABLE esign_envelopes ADD COLUMN IF NOT EXISTS investor_id uuid REFERENCES investors(id) ON DELETE RESTRICT;
ALTER TABLE esign_envelopes ALTER COLUMN contract_group_id DROP NOT NULL;

UPDATE esign_envelopes SET subject_id = contract_group_id
 WHERE subject_id IS NULL AND contract_group_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'esign_envelopes_subject_chk') THEN
    ALTER TABLE esign_envelopes ADD CONSTRAINT esign_envelopes_subject_chk CHECK (
      (subject_type = 'contract_group' AND contract_group_id IS NOT NULL)
      OR (subject_type = 'investor_commitment' AND subject_id IS NOT NULL AND investor_id IS NOT NULL
          AND contract_group_id IS NULL)
    );
  END IF;
END $$;

-- At most one live (not yet terminal) envelope per investor commitment.
CREATE UNIQUE INDEX IF NOT EXISTS esign_envelopes_one_live_per_commitment
  ON esign_envelopes (subject_id)
  WHERE subject_type = 'investor_commitment' AND status IN ('sent', 'viewed', 'otp_verified');
CREATE INDEX IF NOT EXISTS esign_envelopes_org_investor_idx
  ON esign_envelopes (organization_id, investor_id) WHERE investor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS esign_envelopes_org_subject_idx
  ON esign_envelopes (organization_id, subject_type, subject_id);

ALTER TABLE capital_drawdowns
  ADD COLUMN IF NOT EXISTS capital_call_allocation_id uuid REFERENCES capital_call_allocations(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS capital_drawdowns_call_alloc_commitment_unique
  ON capital_drawdowns (capital_call_allocation_id, commitment_id)
  WHERE capital_call_allocation_id IS NOT NULL;
