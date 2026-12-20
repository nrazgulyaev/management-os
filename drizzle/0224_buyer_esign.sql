-- Migration 0224 — buyer-contract e-signature envelopes + evidence trail.
-- Provider-agnostic: `provider` = 'internal' today (emailed OTP + typed name +
-- consent + document hash); a real provider (e.g. Privy.id) can set its own
-- id + provider_ref later. NOT a certified (PSrE) signature. Idempotent.

CREATE TABLE IF NOT EXISTS esign_envelopes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  contract_group_id uuid NOT NULL REFERENCES contract_groups(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'internal',
  provider_ref text,
  -- sent | viewed | otp_verified | signed | revoked | superseded
  status text NOT NULL DEFAULT 'sent',
  document_title text NOT NULL,
  -- Frozen terms shown to the signer + SHA-256 (hex) of their canonical JSON.
  document_snapshot jsonb NOT NULL,
  document_hash text NOT NULL,
  signer_name text NOT NULL,
  signer_email text NOT NULL,
  -- SHA-256 of the random link token; the raw token is never stored.
  token_hash text NOT NULL,
  token_expires_at timestamptz NOT NULL,
  -- One-time code, hashed (salted, bound to envelope id). Never stored plain.
  otp_hash text,
  otp_salt text,
  otp_expires_at timestamptz,
  otp_attempts integer NOT NULL DEFAULT 0,
  otp_sent_count integer NOT NULL DEFAULT 0,
  otp_channel text,
  otp_last_sent_at timestamptz,
  sent_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  first_viewed_at timestamptz,
  otp_verified_at timestamptz,
  signed_at timestamptz,
  -- Captured at signing.
  typed_name text,
  consent_text text,
  signed_ip text,
  signed_user_agent text,
  voided_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS esign_envelopes_token_hash_unique ON esign_envelopes (token_hash);
CREATE INDEX IF NOT EXISTS esign_envelopes_org_group_idx ON esign_envelopes (organization_id, contract_group_id);
-- At most one live (not yet terminal) envelope per contract group.
CREATE UNIQUE INDEX IF NOT EXISTS esign_envelopes_one_live_per_group
  ON esign_envelopes (contract_group_id)
  WHERE status IN ('sent', 'viewed', 'otp_verified');

-- Append-only evidence trail.
CREATE TABLE IF NOT EXISTS esign_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  envelope_id uuid NOT NULL REFERENCES esign_envelopes(id) ON DELETE CASCADE,
  -- sent | link_emailed | viewed | otp_sent | otp_failed | otp_verified | signed | revoked | voided | refused
  event_type text NOT NULL,
  ip_address text,
  user_agent text,
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS esign_events_envelope_idx ON esign_events (envelope_id, created_at);
CREATE INDEX IF NOT EXISTS esign_events_org_idx ON esign_events (organization_id);
