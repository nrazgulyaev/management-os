-- =============================================================================
-- 0197 — Platform impersonation sessions (Stage 10.7 Phase 4 #6)
--
-- "View as customer": a verified platform operator (PLATFORM_ADMIN_EMAILS) or
-- support user (PLATFORM_SUPPORT_EMAILS) can browse a tenant's cabinets
-- READ-ONLY. The browser cookie is HMAC-signed and short-lived, but the
-- authoritative record is this row:
--   * a session can be revoked server-side (ended_at) — Exit really ends it,
--     a leaked cookie dies with it;
--   * one row per session (started_at / expires_at / last_seen_at /
--     ended_at) is the audit trail — not one row per request. last_seen_at is
--     refreshed at most once a minute by the resolver.
--
-- Additive, idempotent, safe to re-run. No data backfill.
-- =============================================================================

CREATE TABLE IF NOT EXISTS platform_impersonation_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id   uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tier            text NOT NULL DEFAULT 'admin',
  started_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  ended_at        timestamptz,
  ended_reason    text
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'platform_impersonation_sessions_tier_check'
  ) THEN
    ALTER TABLE platform_impersonation_sessions
      ADD CONSTRAINT platform_impersonation_sessions_tier_check
      CHECK (tier IN ('admin', 'support'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS platform_impersonation_sessions_admin_idx
  ON platform_impersonation_sessions (admin_user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS platform_impersonation_sessions_org_idx
  ON platform_impersonation_sessions (organization_id, started_at DESC);

-- Server-only table (accessed by the app over the pooler connection, never by
-- the browser's anon/auth key).
ALTER TABLE platform_impersonation_sessions ENABLE ROW LEVEL SECURITY;
