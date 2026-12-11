-- =============================================================================
-- 0198 — Staff invitations carry Management OS (internal) roles too
--
-- Team invitations could only carry Development OS "cabinet" roles
-- (role_key, CHECK-limited to construction roles), so a villa-management
-- company could not invite a housekeeper, villa manager, receptionist, …
-- through the main "Add employee" flow.
--
--   * internal_role_key: the internal role granted on accept (user_roles),
--     e.g. housekeeper / property_manager / concierge / super_admin
--     (= organisation admin). Validated against roles.key by the app.
--   * role_key becomes nullable: a Management OS invite may carry only an
--     internal role. At least one of the two is required.
--
-- Additive, idempotent, safe to re-run. No data backfill (existing rows keep
-- their role_key).
-- =============================================================================

ALTER TABLE team_invitations
  ADD COLUMN IF NOT EXISTS internal_role_key text;

ALTER TABLE team_invitations
  ALTER COLUMN role_key DROP NOT NULL;

ALTER TABLE team_invitations
  DROP CONSTRAINT IF EXISTS team_invitations_has_role;
ALTER TABLE team_invitations
  ADD CONSTRAINT team_invitations_has_role
  CHECK (role_key IS NOT NULL OR internal_role_key IS NOT NULL);
