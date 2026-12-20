-- Villa compliance radar: register for permits / licences / leases / insurance /
-- visas / contracts / tax that have no dated home elsewhere, plus a log that
-- makes the daily alert job idempotent (one alert per item per threshold per expiry date).
CREATE TABLE IF NOT EXISTS compliance_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  villa_id uuid REFERENCES villas(id) ON DELETE SET NULL,
  staff_id uuid REFERENCES staff(id) ON DELETE SET NULL,
  category text NOT NULL DEFAULT 'other',
  title text NOT NULL,
  reference_number text,
  issuer text,
  issued_on date,
  expires_on date,
  renewal_lead_days integer NOT NULL DEFAULT 60,
  responsible_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  document_url text,
  notes text,
  status text NOT NULL DEFAULT 'active',
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compliance_items_category_check CHECK (category IN
    ('permit','licence','lease','insurance','visa_kitas','contract','tax','other')),
  CONSTRAINT compliance_items_status_check CHECK (status IN ('active','renewing','renewed','archived')),
  CONSTRAINT compliance_items_lead_check CHECK (renewal_lead_days BETWEEN 1 AND 730)
);
CREATE INDEX IF NOT EXISTS compliance_items_org_expiry_idx ON compliance_items (organization_id, expires_on);
CREATE INDEX IF NOT EXISTS compliance_items_villa_idx ON compliance_items (villa_id);

CREATE TABLE IF NOT EXISTS compliance_alert_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_key text NOT NULL,
  threshold_days integer NOT NULL,
  expires_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compliance_alert_log_uniq UNIQUE (organization_id, source_key, threshold_days, expires_on)
);
