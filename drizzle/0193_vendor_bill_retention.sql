-- =============================================================================
-- 0193 — Retention (holdback) on vendor bills (Stage 10.7 Phase 4 #4)
--
-- Construction contracts hold back a share of each contractor bill (typically
-- 5–10%) until the work is accepted / the defects period ends. Until now a
-- bill could only be paid in full, so the holdback lived in spreadsheets.
--
--   retention_percent        — % of the bill subtotal (net of tax) held back
--   retention_minor          — the amount held, in the bill's currency
--   retention_released_minor — how much of it has been released for payment
--   retention_due_date       — when the holdback is expected to be released
--   retention_released_at / _by / _note — who released it, when and why
--
-- Payments may not dip into unreleased retention:
--   payable now = total - paid - (retention - released)
-- Additive with zero defaults (existing bills keep behaving exactly as
-- before); safe to re-run.
-- =============================================================================

ALTER TABLE dev_invoices
  ADD COLUMN IF NOT EXISTS retention_percent numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retention_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retention_released_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retention_due_date date,
  ADD COLUMN IF NOT EXISTS retention_released_at timestamptz,
  ADD COLUMN IF NOT EXISTS retention_released_by uuid
    REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retention_release_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'dev_invoices_retention_check'
  ) THEN
    ALTER TABLE dev_invoices
      ADD CONSTRAINT dev_invoices_retention_check CHECK (
        retention_percent >= 0 AND retention_percent <= 50
        AND retention_minor >= 0
        AND retention_minor <= total_minor
        AND retention_released_minor >= 0
        AND retention_released_minor <= retention_minor
      );
  END IF;
END $$;

-- "Retention held" lists: open holdbacks per org.
CREATE INDEX IF NOT EXISTS dev_invoices_retention_open_idx
  ON dev_invoices (organization_id, retention_due_date)
  WHERE retention_minor > retention_released_minor;
