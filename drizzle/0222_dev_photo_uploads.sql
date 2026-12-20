-- 0222 — Dev OS photo destinations (W7).
-- Quick photos / queued site-report photos get a real destination through the
-- signed-upload pipeline, idempotent on client_upload_id. A row is created at
-- "request upload" (pending) and finalised at "register" (uploaded). Photos
-- without a report land in the project photo inbox (target_kind = 'inbox') where
-- staff attach them to a site report or punch item later. Idempotent.

CREATE TABLE IF NOT EXISTS "dev_photo_uploads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "client_upload_id" uuid NOT NULL,
  -- site_report | inbox
  "target_kind" text NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "site_report_id" uuid REFERENCES "site_reports"("id") ON DELETE cascade,
  -- optional unit (villa) and free-text location for inbox photos
  "villa_id" uuid REFERENCES "villas"("id") ON DELETE set null,
  "location" text,
  "caption" text,
  "file_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "size_bytes" bigint NOT NULL,
  "storage_bucket" text NOT NULL,
  "storage_path" text NOT NULL,
  -- pending | uploaded
  "upload_status" text NOT NULL DEFAULT 'pending',
  "taken_at" timestamptz,
  "gps_lat" numeric(10,7),
  "gps_lng" numeric(10,7),
  "document_id" uuid REFERENCES "documents"("id") ON DELETE set null,
  "site_report_photo_id" uuid REFERENCES "site_report_photos"("id") ON DELETE set null,
  -- inbox triage: open | attached | discarded (NULL for site_report target)
  "inbox_status" text,
  "attached_site_report_id" uuid REFERENCES "site_reports"("id") ON DELETE set null,
  "attached_punch_item_id" uuid REFERENCES "punch_items"("id") ON DELETE set null,
  "attached_by" uuid REFERENCES "app_users"("id") ON DELETE set null,
  "attached_at" timestamptz,
  "uploaded_by" uuid REFERENCES "app_users"("id") ON DELETE set null,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "uploaded_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "dev_photo_uploads_client_uidx" ON "dev_photo_uploads" ("client_upload_id");
CREATE INDEX IF NOT EXISTS "dev_photo_uploads_inbox_idx" ON "dev_photo_uploads" ("organization_id", "project_id", "inbox_status") WHERE "target_kind" = 'inbox';
CREATE INDEX IF NOT EXISTS "dev_photo_uploads_report_idx" ON "dev_photo_uploads" ("site_report_id") WHERE "site_report_id" IS NOT NULL;
