-- 0232 Data room (wave 9): per-project investor data rooms with folders, document links
-- (existing `documents` rows + private storage), per-investor / per-prospect access
-- grants with expiry + revoke, an NDA-acknowledge gate (typed name + consent) and an
-- append-only view log. Files are only ever served through short-lived signed URLs
-- generated per request after the grant + NDA checks. Prospect links are random
-- tokens stored ONLY as a sha256 hash.

CREATE TABLE IF NOT EXISTS data_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  nda_required boolean NOT NULL DEFAULT true,
  nda_text text NOT NULL DEFAULT 'I will keep the contents of this data room confidential and use them only to evaluate this investment.',
  watermark boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_rooms_org_project_idx ON data_rooms (organization_id, project_id);

CREATE TABLE IF NOT EXISTS data_room_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES data_rooms(id) ON DELETE CASCADE,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_room_folders_room_idx ON data_room_folders (room_id, sort_order);

CREATE TABLE IF NOT EXISTS data_room_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES data_rooms(id) ON DELETE CASCADE,
  folder_id uuid REFERENCES data_room_folders(id) ON DELETE SET NULL,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  added_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS data_room_documents_room_doc_key ON data_room_documents (room_id, document_id);

CREATE TABLE IF NOT EXISTS data_room_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES data_rooms(id) ON DELETE CASCADE,
  investor_id uuid REFERENCES investors(id) ON DELETE CASCADE,
  prospect_id uuid REFERENCES capital_raise_prospects(id) ON DELETE CASCADE,
  label text NOT NULL,
  -- sha256 of the secret link token (prospects only); the token itself is never stored.
  token_hash text,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  nda_accepted_at timestamptz,
  nda_signed_name text,
  nda_text_hash text,
  nda_ip text,
  nda_user_agent text,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT data_room_grants_one_subject CHECK (
    (investor_id IS NOT NULL AND prospect_id IS NULL AND token_hash IS NULL)
    OR (investor_id IS NULL AND prospect_id IS NOT NULL AND token_hash IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS data_room_grants_room_idx ON data_room_grants (room_id);
CREATE INDEX IF NOT EXISTS data_room_grants_investor_idx ON data_room_grants (investor_id) WHERE investor_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS data_room_grants_token_key ON data_room_grants (token_hash) WHERE token_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS data_room_grants_live_investor_key ON data_room_grants (room_id, investor_id) WHERE investor_id IS NOT NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS data_room_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  room_id uuid NOT NULL REFERENCES data_rooms(id) ON DELETE CASCADE,
  grant_id uuid NOT NULL REFERENCES data_room_grants(id) ON DELETE CASCADE,
  document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  -- open | download | room_open
  action text NOT NULL CHECK (action IN ('open','download','room_open')),
  viewer_label text NOT NULL,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS data_room_views_room_idx ON data_room_views (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS data_room_views_grant_idx ON data_room_views (grant_id, created_at DESC);
