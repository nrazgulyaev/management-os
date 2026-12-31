-- 0320: approval limits belong to a company.
--   organization_id NULL = the standard set every company starts with. It is never edited from the app.
--   A company gets its own copy of the set at its first change (see approval-thresholds-store.ts);
--   from then on only its own rows count for it, including switched-off ones.
-- Additive. No existing limit changes, and every company keeps seeing the limits it sees today.
-- Safe with the code that was running before it: that code ignores the column.
SET LOCAL lock_timeout = '5s';

ALTER TABLE approval_thresholds
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS approval_thresholds_organization_idx ON approval_thresholds (organization_id);

COMMENT ON COLUMN approval_thresholds.organization_id IS
  'Company the limit belongs to. NULL = standard set used by a company that has no rows of its own.';
