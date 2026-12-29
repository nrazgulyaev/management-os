-- 0264: what the cleaner does and sees, and the linen.
--   1. cleaning_progress: the cleaner took the task and set off. One row per task and person:
--      a task given to somebody else starts again.
--   2. cleaning_notes: what the cleaner wrote or dictated, and the tasks made out of it.
--   3. cleaning_photo_checks: what the AI saw on a photo. It advises, a person decides.
--   4. linen_loads, linen_load_items: linen to send, at the laundry, back.
-- Additive: nothing existing is changed. Apply before deploying the code that uses it.
-- RLS has no policy on purpose: only the server reads these tables.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS cleaning_progress (
  task_id uuid NOT NULL REFERENCES operation_tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  on_way_at timestamptz,
  PRIMARY KEY (task_id, user_id)
);

CREATE TABLE IF NOT EXISTS cleaning_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES operation_tasks(id) ON DELETE CASCADE,
  checklist_item_id uuid REFERENCES task_checklist_items(id) ON DELETE SET NULL,
  author_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('note', 'problem')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1500),
  -- The same in English, when it was written in another language.
  body_en text,
  by_voice boolean NOT NULL DEFAULT false,
  -- When it was read for problems, by the AI or by the plain rules. Null = still to read.
  read_at timestamptz,
  attempts smallint NOT NULL DEFAULT 0,
  made_task_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cleaning_notes_task_idx ON cleaning_notes (task_id, created_at);
CREATE INDEX IF NOT EXISTS cleaning_notes_unread_idx ON cleaning_notes (organization_id, created_at) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS cleaning_photo_checks (
  attachment_id uuid PRIMARY KEY REFERENCES task_attachments(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES operation_tasks(id) ON DELETE CASCADE,
  -- ok = as it should be, look = something to look at, unclear = the photo does not show it.
  verdict text CHECK (verdict IN ('ok', 'look', 'unclear')),
  damage boolean NOT NULL DEFAULT false,
  finding text,
  finding_id text,
  attempts smallint NOT NULL DEFAULT 0,
  checked_at timestamptz
);
CREATE INDEX IF NOT EXISTS cleaning_photo_checks_task_idx ON cleaning_photo_checks (task_id);

CREATE TABLE IF NOT EXISTS linen_loads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting', 'sent', 'back')),
  laundry text CHECK (char_length(laundry) <= 80),
  sent_at timestamptz,
  sent_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  back_at timestamptz,
  back_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  note text CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'collecting' OR sent_at IS NOT NULL),
  CHECK ((status = 'back') = (back_at IS NOT NULL))
);
-- One pile of dirty linen per company.
CREATE UNIQUE INDEX IF NOT EXISTS linen_loads_collecting_uidx ON linen_loads (organization_id) WHERE status = 'collecting';
CREATE INDEX IF NOT EXISTS linen_loads_org_idx ON linen_loads (organization_id, status, sent_at DESC);

CREATE TABLE IF NOT EXISTS linen_load_items (
  load_id uuid NOT NULL REFERENCES linen_loads(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('sheet', 'duvet_cover', 'pillowcase', 'bath_towel', 'hand_towel', 'pool_towel', 'bath_mat', 'other')),
  quantity integer NOT NULL CHECK (quantity BETWEEN 0 AND 5000),
  back_quantity integer CHECK (back_quantity BETWEEN 0 AND 5000),
  PRIMARY KEY (load_id, kind)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cleaning_progress', 'cleaning_notes', 'cleaning_photo_checks', 'linen_loads', 'linen_load_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
