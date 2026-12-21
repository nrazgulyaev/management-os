-- Wave 11 B: offline-first field sync. Idempotency keys for queued field ops
-- (inspection answers/completion, punch create/transition) and photos. Idempotent.

-- One receipt per (org, client op id): replaying an op returns the stored result.
CREATE TABLE IF NOT EXISTS "field_op_receipts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "client_op_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "actor_user_id" uuid REFERENCES "app_users"("id") ON DELETE SET NULL,
  -- pending (claimed, running) | done
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','done')),
  "result" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS "field_op_receipts_org_op_uq" ON "field_op_receipts" ("organization_id", "client_op_id");

-- Punch items created offline are addressed by their client op id until synced.
ALTER TABLE "punch_items" ADD COLUMN IF NOT EXISTS "client_op_id" uuid;
CREATE UNIQUE INDEX IF NOT EXISTS "punch_items_org_client_op_uq" ON "punch_items" ("organization_id", "client_op_id") WHERE "client_op_id" IS NOT NULL;

ALTER TABLE "punch_item_photos" ADD COLUMN IF NOT EXISTS "client_upload_id" uuid;
CREATE UNIQUE INDEX IF NOT EXISTS "punch_item_photos_org_client_upload_uq" ON "punch_item_photos" ("organization_id", "client_upload_id") WHERE "client_upload_id" IS NOT NULL;

-- Inspection photo: which queued upload produced the current photo (retry = no-op).
ALTER TABLE "inspection_items" ADD COLUMN IF NOT EXISTS "photo_client_upload_id" uuid;
