-- Wave 10: management unified inbox. Per-org triage state (assignee, open/snoozed/closed, read marker) and
-- internal notes for conversations that live in several source stores. A conversation is addressed by
-- (kind, source_id): thread = conversation_threads, concierge = guest_ai_concierge_sessions,
-- direct = direct_booking_guest_message_threads, owner = owner_threads.
CREATE TABLE IF NOT EXISTS inbox_conversation_state (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind text NOT NULL,
  source_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open',
  snoozed_until timestamptz,
  assigned_to_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  last_read_at timestamptz,
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, kind, source_id),
  CONSTRAINT inbox_conversation_state_kind_chk CHECK (kind IN ('thread','concierge','direct','owner')),
  CONSTRAINT inbox_conversation_state_status_chk CHECK (status IN ('open','snoozed','closed'))
);
CREATE INDEX IF NOT EXISTS inbox_conversation_state_assignee_idx
  ON inbox_conversation_state (organization_id, assigned_to_user_id);

CREATE TABLE IF NOT EXISTS inbox_conversation_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind text NOT NULL,
  source_id uuid NOT NULL,
  author_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inbox_conversation_notes_kind_chk CHECK (kind IN ('thread','concierge','direct','owner'))
);
CREATE INDEX IF NOT EXISTS inbox_conversation_notes_conv_idx
  ON inbox_conversation_notes (organization_id, kind, source_id, created_at);
