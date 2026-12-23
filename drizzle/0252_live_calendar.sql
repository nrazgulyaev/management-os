-- 0252: the working calendar.
--   1. A night of a villa can carry a minimum stay and closures, not only a price.
--   2. calendar_changes: what a person changed in the calendar, so it can be undone.
--   3. org_work_tools: the calendar and the manager's desk are switched on per company.
-- Additive. Nothing changes for a company until it switches a tool on.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
-- NULL price = no price typed for this night, the price rules decide.
ALTER TABLE villa_rate_overrides ALTER COLUMN nightly_rate_minor DROP NOT NULL;
ALTER TABLE villa_rate_overrides ADD COLUMN IF NOT EXISTS min_stay integer;
ALTER TABLE villa_rate_overrides ADD COLUMN IF NOT EXISTS closed boolean NOT NULL DEFAULT false;
ALTER TABLE villa_rate_overrides ADD COLUMN IF NOT EXISTS closed_to_arrival boolean NOT NULL DEFAULT false;
ALTER TABLE villa_rate_overrides ADD COLUMN IF NOT EXISTS closed_to_departure boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'villa_rate_overrides_min_stay_check') THEN
    ALTER TABLE villa_rate_overrides ADD CONSTRAINT villa_rate_overrides_min_stay_check CHECK (min_stay BETWEEN 1 AND 365);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'villa_rate_overrides_not_empty_check') THEN
    ALTER TABLE villa_rate_overrides ADD CONSTRAINT villa_rate_overrides_not_empty_check
      CHECK (nightly_rate_minor IS NOT NULL OR min_stay IS NOT NULL OR closed OR closed_to_arrival OR closed_to_departure);
  END IF;
END $$;

-- One change can touch thousands of nights: tell the channels once per villa, not once per night.
CREATE OR REPLACE FUNCTION fn_channel_overrides_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(x.villa_id, 'rates', min(x.stay_date), max(x.stay_date) + 1, 'price_override')
     FROM changed x JOIN channel_villa_links l ON l.villa_id = x.villa_id
    GROUP BY x.villa_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_channel_outbox ON villa_rate_overrides;
DROP TRIGGER IF EXISTS trg_channel_outbox_ins ON villa_rate_overrides;
DROP TRIGGER IF EXISTS trg_channel_outbox_upd ON villa_rate_overrides;
DROP TRIGGER IF EXISTS trg_channel_outbox_upd_old ON villa_rate_overrides;
DROP TRIGGER IF EXISTS trg_channel_outbox_del ON villa_rate_overrides;
CREATE TRIGGER trg_channel_outbox_ins AFTER INSERT ON villa_rate_overrides
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION fn_channel_overrides_changed();
CREATE TRIGGER trg_channel_outbox_upd AFTER UPDATE ON villa_rate_overrides
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION fn_channel_overrides_changed();
CREATE TRIGGER trg_channel_outbox_upd_old AFTER UPDATE ON villa_rate_overrides
  REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION fn_channel_overrides_changed();
CREATE TRIGGER trg_channel_outbox_del AFTER DELETE ON villa_rate_overrides
  REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION fn_channel_overrides_changed();

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS calendar_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('nights', 'block_create', 'block_cancel')),
  summary text NOT NULL,
  -- nights: [{v, d, b, a}] = villa, date, before, after. blocks: [{id}].
  items jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  undone_by uuid REFERENCES app_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS calendar_changes_actor_idx ON calendar_changes (organization_id, actor_user_id, created_at DESC);

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_work_tools (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  live_calendar boolean NOT NULL DEFAULT false,
  manager_desk boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_changes', 'org_work_tools'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
