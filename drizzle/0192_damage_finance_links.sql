-- =============================================================================
-- 0192 — Damage report → finance bridge (Stage 10.7 Phase 4 #4)
--
-- A resolved damage report recorded its repair cost on the report only; no
-- expense, guest charge or owner-statement line was ever created. The
-- resolve action now posts:
--   * an expense_lines row (repair cost; owner- or management-borne per
--     damage_reports.owner_chargeable) on repaired / charged,
--   * a revenue_lines row (damage_recovery) + a booking_charges row on the
--     guest folio when the damage is charged to the guest.
-- These columns link the report to what it posted so a retry or a second
-- transition updates the same rows instead of double-posting.
-- Additive, nullable; safe to re-run.
-- =============================================================================

ALTER TABLE damage_reports
  ADD COLUMN IF NOT EXISTS expense_line_id uuid
    REFERENCES expense_lines(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recovery_revenue_line_id uuid
    REFERENCES revenue_lines(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS booking_charge_id uuid
    REFERENCES booking_charges(id) ON DELETE SET NULL;
