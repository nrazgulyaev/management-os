-- Wave 9: per-org account-code mapping for accounting export (Xero manual
-- journal / Jurnal.id CSV). One row per (org, target system, our account code).
CREATE TABLE IF NOT EXISTS "gl_export_account_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "system" text NOT NULL CHECK ("system" IN ('xero','jurnal')),
  "account_code" text NOT NULL,
  "external_code" text NOT NULL,
  "external_name" text,
  "updated_by" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "gl_export_map_org_sys_code_uq"
  ON "gl_export_account_mappings" ("organization_id","system","account_code");
