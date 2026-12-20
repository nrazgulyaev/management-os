-- Wave 8: commitments extracted from outbound staff messages in guest chats.
CREATE TABLE IF NOT EXISTS concierge_commitments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- 'concierge' = guest_ai_concierge_messages (staff reply), 'thread' = conversation_messages (outbound)
  source_kind text NOT NULL,
  source_message_id uuid NOT NULL,
  seq integer NOT NULL DEFAULT 0,
  session_id uuid,
  thread_id uuid,
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  guest_id uuid REFERENCES guests(id) ON DELETE SET NULL,
  villa_id uuid REFERENCES villas(id) ON DELETE SET NULL,
  text text NOT NULL,
  due_at timestamptz,
  owner_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open',
  confidence numeric(3,2) NOT NULL DEFAULT 0.5,
  extracted_by text NOT NULL DEFAULT 'heuristic',
  resolved_at timestamptz,
  resolved_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT concierge_commitments_status_chk CHECK (status IN ('open','done','dismissed')),
  CONSTRAINT concierge_commitments_source_chk CHECK (extracted_by IN ('ai','heuristic'))
);
CREATE UNIQUE INDEX IF NOT EXISTS concierge_commitments_source_uidx
  ON concierge_commitments (organization_id, source_kind, source_message_id, seq);
CREATE INDEX IF NOT EXISTS concierge_commitments_org_status_due_idx
  ON concierge_commitments (organization_id, status, due_at);
CREATE INDEX IF NOT EXISTS concierge_commitments_booking_idx
  ON concierge_commitments (organization_id, booking_id);
CREATE INDEX IF NOT EXISTS concierge_commitments_session_idx
  ON concierge_commitments (organization_id, session_id);

-- One row per message already scanned (even when nothing was found), so the
-- job never re-spends AI budget on the same message.
CREATE TABLE IF NOT EXISTS concierge_commitment_scans (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_kind text NOT NULL,
  source_message_id uuid NOT NULL,
  method text NOT NULL,
  found integer NOT NULL DEFAULT 0,
  scanned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, source_kind, source_message_id)
);
