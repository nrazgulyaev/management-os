-- Needs-attention inbox: per-user snooze / dismiss state for aggregated issues.
-- An item's stable key is "<kind>:<entityId>"; `fingerprint` captures the item's
-- state when it was snoozed/dismissed so it re-appears if that state changes.
CREATE TABLE IF NOT EXISTS attention_item_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  kind text NOT NULL,
  entity_id uuid NOT NULL,
  fingerprint text NOT NULL DEFAULT '',
  action text NOT NULL,
  snoozed_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attention_item_states_action_chk CHECK (action IN ('snoozed', 'dismissed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS attention_item_states_user_key_uidx
  ON attention_item_states (organization_id, user_id, item_key);
CREATE INDEX IF NOT EXISTS attention_item_states_org_user_idx
  ON attention_item_states (organization_id, user_id);
