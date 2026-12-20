-- Dev OS sales: per-user opt-in for the 08:00 Bali "morning summary" in-app notification.
-- last_sent_on (Bali date) makes the daily job idempotent per user.
CREATE TABLE IF NOT EXISTS dev_sales_digest_prefs (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  last_sent_on date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS dev_sales_digest_prefs_enabled_idx ON dev_sales_digest_prefs (organization_id) WHERE enabled;
