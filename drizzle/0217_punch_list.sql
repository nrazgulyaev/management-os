-- 0217 — Punch list / snag list (Dev OS construction).
-- One snag per row, per project and unit (villa); photos reuse the documents table +
-- dev-os-site-photos bucket (same pipeline as qa_qc_issue_photos). Idempotent.

CREATE TABLE IF NOT EXISTS "punch_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "villa_id" uuid REFERENCES "villas"("id") ON DELETE set null,
  "code" text NOT NULL,
  "location" text,
  "trade" text NOT NULL DEFAULT 'other',
  "description" text NOT NULL,
  -- low | medium | high | critical
  "priority" text NOT NULL DEFAULT 'medium',
  "vendor_id" uuid REFERENCES "vendors"("id") ON DELETE set null,
  "assignee_user_id" uuid REFERENCES "app_users"("id") ON DELETE set null,
  "due_date" date,
  -- open | in_progress | ready_for_review | closed
  "status" text NOT NULL DEFAULT 'open',
  "rejection_reason" text,
  "rejected_count" integer NOT NULL DEFAULT 0,
  "drawing_id" uuid REFERENCES "drawings"("id") ON DELETE set null,
  "sheet_ref" text,
  "created_by" uuid REFERENCES "app_users"("id") ON DELETE set null,
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "punch_items_org_code_uq" ON "punch_items" ("organization_id", "code");
CREATE INDEX IF NOT EXISTS "punch_items_project_status_idx" ON "punch_items" ("organization_id", "project_id", "status");
CREATE INDEX IF NOT EXISTS "punch_items_villa_idx" ON "punch_items" ("villa_id") WHERE "villa_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "punch_items_vendor_idx" ON "punch_items" ("vendor_id") WHERE "vendor_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "punch_item_photos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "punch_item_id" uuid NOT NULL REFERENCES "punch_items"("id") ON DELETE cascade,
  "document_id" uuid NOT NULL REFERENCES "documents"("id"),
  -- before | after
  "kind" text NOT NULL DEFAULT 'before',
  "caption" text,
  "uploaded_by" uuid REFERENCES "app_users"("id") ON DELETE set null,
  "uploaded_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "punch_item_photos_item_idx" ON "punch_item_photos" ("punch_item_id");
