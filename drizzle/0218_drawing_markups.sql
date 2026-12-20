-- Drawing markup + pin-to-sheet (Dev OS). Normalized (0..1) geometry per page,
-- tied to a drawing revision; org-scoped. Generic link to RFIs / punch items.
CREATE TABLE IF NOT EXISTS drawing_markups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  drawing_id uuid NOT NULL REFERENCES drawings(id) ON DELETE CASCADE,
  revision_id uuid NOT NULL REFERENCES drawing_revisions(id) ON DELETE CASCADE,
  page integer NOT NULL DEFAULT 1,
  kind text NOT NULL,
  anchor_x double precision NOT NULL,
  anchor_y double precision NOT NULL,
  geometry jsonb NOT NULL DEFAULT '{}'::jsonb,
  body text,
  color text NOT NULL DEFAULT '#2563eb',
  status text NOT NULL DEFAULT 'open',
  linked_entity_type text,
  linked_entity_id uuid,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  resolved_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT drawing_markups_kind_chk CHECK (kind IN ('comment','issue','rfi','punch','rect','cloud','arrow','text')),
  CONSTRAINT drawing_markups_status_chk CHECK (status IN ('open','resolved')),
  CONSTRAINT drawing_markups_norm_chk CHECK (anchor_x BETWEEN 0 AND 1 AND anchor_y BETWEEN 0 AND 1 AND page >= 1)
);
CREATE INDEX IF NOT EXISTS drawing_markups_revision_idx ON drawing_markups (revision_id);
CREATE INDEX IF NOT EXISTS drawing_markups_drawing_idx ON drawing_markups (drawing_id);
CREATE INDEX IF NOT EXISTS drawing_markups_org_idx ON drawing_markups (organization_id);
CREATE INDEX IF NOT EXISTS drawing_markups_link_idx ON drawing_markups (linked_entity_type, linked_entity_id);
