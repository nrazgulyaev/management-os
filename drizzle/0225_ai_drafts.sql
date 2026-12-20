-- Migration 0225 — AI drafts review queue (docs/AI-WRITE-SAFETY.md).
-- AI draft tools (MCP scope mcp:draft / signed-in user) only ever INSERT here.
-- A human approves or rejects in the app; only approval creates the real
-- record (maintenance ticket / CRM task). Idempotent per (org, key). Idempotent SQL.

CREATE TABLE IF NOT EXISTS ai_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- maintenance_ticket | lead_followup | thread_reply
  kind text NOT NULL,
  tool_name text NOT NULL,
  -- pending | approved | rejected
  status text NOT NULL DEFAULT 'pending',
  idempotency_key text NOT NULL,
  -- SHA-256 hex of (tool, normalized payload); the confirm call must echo it.
  payload_hash text NOT NULL,
  payload jsonb NOT NULL,
  summary text NOT NULL,
  -- mcp | app
  created_via text NOT NULL DEFAULT 'mcp',
  created_by_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  -- api key id / oauth grant id of the connector that made the draft
  source_ref text,
  reviewed_by_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  result_entity_type text,
  result_entity_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_drafts_org_key_uq UNIQUE (organization_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ai_drafts_org_status_idx ON ai_drafts (organization_id, status, created_at DESC);
