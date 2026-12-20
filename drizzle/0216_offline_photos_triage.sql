-- W6: idempotent offline photo uploads. The field PWA generates a client id per
-- queued photo; retries after a lost response must not create duplicates.
ALTER TABLE task_attachments ADD COLUMN IF NOT EXISTS client_upload_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS task_attachments_client_upload_uidx
  ON task_attachments (client_upload_id) WHERE client_upload_id IS NOT NULL;

-- W6: photo-maintenance triage (EMERGENCY / TODAY / THIS WEEK / WHENEVER).
-- The confirmed level also sets severity (p0..p3) so the existing SLA scan
-- keeps working; these columns record the suggestion + who/when/why.
ALTER TABLE maintenance_tickets ADD COLUMN IF NOT EXISTS triage_level text;
ALTER TABLE maintenance_tickets ADD COLUMN IF NOT EXISTS triage_suggested_level text;
ALTER TABLE maintenance_tickets ADD COLUMN IF NOT EXISTS triage_reason text;
ALTER TABLE maintenance_tickets ADD COLUMN IF NOT EXISTS triage_guest_in_house boolean;
ALTER TABLE maintenance_tickets ADD COLUMN IF NOT EXISTS triage_by uuid REFERENCES app_users(id) ON DELETE SET NULL;
ALTER TABLE maintenance_tickets ADD COLUMN IF NOT EXISTS triage_at timestamptz;
