-- 0242 White-label branding for EXTERNAL surfaces (investor / buyer / owner portals, guest stay app,
-- emails, PDFs). One row per organization. Internal Mgmt/Dev OS chrome is NOT rebranded.
-- Fallback when no row exists = the current Arconique look. Accent is stored as validated #RRGGBB;
-- the app contrast-checks it (WCAG AA for text) at save time and again at render time.

CREATE TABLE IF NOT EXISTS org_branding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  display_name text,
  logo_url text,
  logo_storage_path text,
  logo_mime text,
  accent_hex text,
  support_email text,
  support_phone text,
  legal_name text,
  show_powered_by boolean NOT NULL DEFAULT true,
  updated_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT org_branding_accent_hex_chk CHECK (accent_hex IS NULL OR accent_hex ~ '^#[0-9a-fA-F]{6}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS org_branding_org_uidx ON org_branding (organization_id);
