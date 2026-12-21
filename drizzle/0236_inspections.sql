-- Wave 10 B: dedicated inspection flow (Breezeway-style). Org-owned templates,
-- per-turnover/ad-hoc inspection runs, per-item results, and links from failed
-- items to maintenance tickets / damage reports. Idempotent.
CREATE TABLE IF NOT EXISTS "inspection_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "archived_at" timestamptz,
  "created_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "inspection_templates_org_idx" ON "inspection_templates" ("organization_id");

CREATE TABLE IF NOT EXISTS "inspection_template_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "template_id" uuid NOT NULL REFERENCES "inspection_templates"("id") ON DELETE CASCADE,
  "area" text NOT NULL,
  "label" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'major' CHECK ("severity" IN ('minor','major','critical')),
  "photo_required" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "inspection_template_items_tpl_idx" ON "inspection_template_items" ("template_id", "sort_order");

CREATE TABLE IF NOT EXISTS "inspections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "villa_id" uuid NOT NULL REFERENCES "villas"("id") ON DELETE CASCADE,
  "turnover_id" uuid REFERENCES "turnovers"("id") ON DELETE SET NULL,
  "template_id" uuid REFERENCES "inspection_templates"("id") ON DELETE SET NULL,
  "template_name" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'adhoc' CHECK ("kind" IN ('turnover','adhoc')),
  "status" text NOT NULL DEFAULT 'in_progress' CHECK ("status" IN ('in_progress','completed','cancelled')),
  "inspector_user_id" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  "reinspect_of" uuid REFERENCES "inspections"("id") ON DELETE SET NULL,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz,
  "result" text CHECK ("result" IN ('passed','failed')),
  "score_pct" integer,
  "items_total" integer NOT NULL DEFAULT 0,
  "items_failed" integer NOT NULL DEFAULT 0,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "inspections_org_started_idx" ON "inspections" ("organization_id", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "inspections_villa_idx" ON "inspections" ("villa_id");
CREATE INDEX IF NOT EXISTS "inspections_turnover_idx" ON "inspections" ("turnover_id");

CREATE TABLE IF NOT EXISTS "inspection_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "inspection_id" uuid NOT NULL REFERENCES "inspections"("id") ON DELETE CASCADE,
  "area" text NOT NULL,
  "label" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'major' CHECK ("severity" IN ('minor','major','critical')),
  "photo_required" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "result" text NOT NULL DEFAULT 'pending' CHECK ("result" IN ('pending','pass','fail','na')),
  "note" text,
  "photo_bucket" text,
  "photo_path" text,
  "checked_at" timestamptz,
  "maintenance_ticket_id" uuid REFERENCES "maintenance_tickets"("id") ON DELETE SET NULL,
  "damage_report_id" uuid REFERENCES "damage_reports"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "inspection_items_insp_idx" ON "inspection_items" ("inspection_id", "sort_order");

ALTER TABLE "turnovers" ADD COLUMN IF NOT EXISTS "inspected_at" timestamptz;
ALTER TABLE "turnovers" ADD COLUMN IF NOT EXISTS "inspected_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL;
ALTER TABLE "turnovers" ADD COLUMN IF NOT EXISTS "inspection_result" text;
ALTER TABLE "maintenance_tickets" ADD COLUMN IF NOT EXISTS "inspection_item_id" uuid;
ALTER TABLE "damage_reports" ADD COLUMN IF NOT EXISTS "inspection_item_id" uuid;
