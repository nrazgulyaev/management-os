-- =============================================================================
-- 0280 — Role of the person who keeps pools, gardens and common areas
--
-- Adds the staff role `groundskeeper`. Also makes sure that every staff role
-- the "Add employee" form offers has its row: `revenue_manager` had none, so
-- choosing it failed. Additive, idempotent, safe to re-run.
-- =============================================================================

INSERT INTO roles (key, name, description, is_system) VALUES
  ('groundskeeper', 'Gardener and pools', 'Pools, gardens, common areas', true),
  ('revenue_manager', 'Revenue Manager', 'Rates, pricing, revenue reports', true)
ON CONFLICT (key) DO NOTHING;
