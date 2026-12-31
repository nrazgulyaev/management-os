-- 0315: identical villas sold as one type, the way a hotel sells rooms.
--   1. A sales type and its villas: the villas of a rental pool, or a list of its own.
--   2. A booking knows the type it was sold as, and whether its villa may still be changed by the system.
--   3. A listing, a platform connection and the queue can belong to a type instead of one villa.
--   4. Whatever changes a villa's nights or prices also reaches the types that villa is in.
-- Additive. No booking, villa, price or connection changes; nothing is sold by type until a type is created.
-- Safe with the code that was running before it: that code always gives a villa, never a type.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS villa_sales_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
  name text NOT NULL,
  -- Follows the pool, with its dates. NULL = the villas are listed in villa_sales_type_villas.
  villa_pool_id uuid REFERENCES villa_pools(id) ON DELETE RESTRICT,
  -- Its prices, listing card and photos stand for the whole type.
  lead_villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE RESTRICT,
  -- From this many days before arrival the villa no longer changes by itself.
  settle_days smallint NOT NULL DEFAULT 3 CHECK (settle_days BETWEEN 0 AND 60),
  archived_at timestamptz,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS villa_sales_types_org_idx ON villa_sales_types (organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS villa_sales_types_pool_unique ON villa_sales_types (villa_pool_id) WHERE villa_pool_id IS NOT NULL AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS villa_sales_type_villas (
  -- A villa is in one list at a time; the rows go away when the type is archived.
  villa_id uuid PRIMARY KEY REFERENCES villas(id) ON DELETE CASCADE,
  sales_type_id uuid NOT NULL REFERENCES villa_sales_types(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS villa_sales_type_villas_type_idx ON villa_sales_type_villas (sales_type_id);

-- Read by the server only: row level security is on and no policy is given.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['villa_sales_types', 'villa_sales_type_villas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- 2 ---------------------------------------------------------------------------
-- NULL = booked for that very villa: the system never moves such a booking by itself.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS sales_type_id uuid REFERENCES villa_sales_types(id) ON DELETE SET NULL;
-- A person chose the villa: it stays.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS villa_pinned_at timestamptz;
CREATE INDEX IF NOT EXISTS bookings_sales_type_idx ON bookings (sales_type_id, check_in) WHERE sales_type_id IS NOT NULL;

-- 3 ---------------------------------------------------------------------------
-- Either a villa or a type. unit_id is whichever it is.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['channel_villa_links', 'channel_connections', 'channel_outbox'] LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN villa_id DROP NOT NULL', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS sales_type_id uuid REFERENCES villa_sales_types(id) ON DELETE CASCADE', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS unit_id uuid GENERATED ALWAYS AS (COALESCE(sales_type_id, villa_id)) STORED', t);
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', t, t || '_one_unit_check');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ((villa_id IS NULL) <> (sales_type_id IS NULL))', t, t || '_one_unit_check');
  END LOOP;
END $$;
-- The existing rules "one listing per villa" and "one connection per villa and channel" stay as they are.
CREATE UNIQUE INDEX IF NOT EXISTS channel_villa_links_sales_type_unique ON channel_villa_links (sales_type_id) WHERE sales_type_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS channel_connections_sales_type_unique ON channel_connections (sales_type_id, channel) WHERE sales_type_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS channel_outbox_unit_idx ON channel_outbox (unit_id) WHERE status IN ('pending', 'needs_person');

-- Two types of one complex are two kinds of room in one property.
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'channel_villa_links'::regclass AND contype = 'u'
              AND pg_get_constraintdef(oid) = 'UNIQUE (account_id, external_property_id)' LOOP
    EXECUTE format('ALTER TABLE channel_villa_links DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS channel_villa_links_room_unique ON channel_villa_links (account_id, external_property_id, external_room_type_id);

ALTER TABLE channel_alerts ADD COLUMN IF NOT EXISTS sales_type_id uuid REFERENCES villa_sales_types(id) ON DELETE CASCADE;
-- A conversation and a review of a type are answered through the type's listing; villa_id says which villa it was.
ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS sales_type_id uuid REFERENCES villa_sales_types(id) ON DELETE SET NULL;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS sales_type_id uuid REFERENCES villa_sales_types(id) ON DELETE SET NULL;

-- 4 ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_channel_enqueue_link(p_link uuid, p_kind text, p_from date, p_to date, p_reason text, p_channel text DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO channel_outbox (organization_id, villa_id, sales_type_id, channel, kind, date_from, date_to, merge_key, reason)
  SELECT l.organization_id, l.villa_id, l.sales_type_id, p_channel, p_kind, d.f, d.t,
         l.unit_id || ':' || p_kind || ':' || COALESCE(p_channel, '*'), p_reason
    FROM channel_villa_links l
    CROSS JOIN LATERAL (
      SELECT GREATEST(COALESCE(p_from, '-infinity'::date), (now() AT TIME ZONE 'Asia/Makassar')::date) AS f,
             LEAST(COALESCE(p_to, 'infinity'::date), (now() AT TIME ZONE 'Asia/Makassar')::date + 500) AS t
    ) d
   WHERE l.id = p_link AND d.f < d.t
$$;

-- One stay can change what still fits on nights far from it, so the whole count of the type is
-- worked out again: once per transaction, however many bookings moved.
CREATE OR REPLACE FUNCTION fn_channel_enqueue_type(p_type uuid, p_reason text)
RETURNS void LANGUAGE sql AS $$
  SELECT fn_channel_enqueue_link(l.id, 'availability', NULL, NULL, p_reason)
    FROM channel_villa_links l
   WHERE l.sales_type_id = p_type
     AND NOT EXISTS (SELECT 1 FROM channel_outbox x
                      WHERE x.unit_id = l.unit_id AND x.kind = 'availability' AND x.status = 'pending'
                        AND x.created_at = now() AND x.date_from <= (now() AT TIME ZONE 'Asia/Makassar')::date
                        AND x.date_to >= (now() AT TIME ZONE 'Asia/Makassar')::date + 500)
$$;

-- Every type this villa is or was in; the dates of its membership are looked at when sending.
CREATE OR REPLACE FUNCTION fn_channel_enqueue_types_of(p_villa uuid, p_reason text)
RETURNS void LANGUAGE sql AS $$
  SELECT fn_channel_enqueue_type(t.id, p_reason)
    FROM villa_sales_types t
   WHERE t.archived_at IS NULL
     AND EXISTS (SELECT 1 FROM channel_villa_links l WHERE l.sales_type_id = t.id)
     AND ((t.villa_pool_id IS NULL AND EXISTS (SELECT 1 FROM villa_sales_type_villas v WHERE v.sales_type_id = t.id AND v.villa_id = p_villa))
       OR (t.villa_pool_id IS NOT NULL AND EXISTS (SELECT 1 FROM villa_pool_members m WHERE m.pool_id = t.villa_pool_id AND m.villa_id = p_villa)))
$$;

CREATE OR REPLACE FUNCTION fn_channel_enqueue(p_villa uuid, p_kind text, p_from date, p_to date, p_reason text, p_channel text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue_link(l.id, p_kind, p_from, p_to, p_reason, p_channel) FROM channel_villa_links l WHERE l.villa_id = p_villa;
  IF p_kind = 'availability' THEN
    PERFORM fn_channel_enqueue_types_of(p_villa, p_reason);
  ELSE
    -- The type is sold at the prices of its lead villa.
    PERFORM fn_channel_enqueue_link(l.id, p_kind, p_from, p_to, p_reason, p_channel)
       FROM channel_villa_links l JOIN villa_sales_types t ON t.id = l.sales_type_id
      WHERE t.lead_villa_id = p_villa;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION fn_channel_conflict_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v uuid; t uuid;
BEGIN
  IF TG_OP = 'INSERT' AND NOT NEW.conflict_pending THEN RETURN NULL; END IF;
  SELECT villa_id, sales_type_id INTO v, t FROM channel_connections WHERE id = NEW.channel_connection_id;
  IF t IS NOT NULL THEN
    IF NEW.conflict_pending OR (TG_OP = 'UPDATE' AND OLD.conflict_pending) THEN PERFORM fn_channel_enqueue_type(t, 'channel_conflict'); END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.conflict_pending THEN
    PERFORM fn_channel_enqueue(v, 'availability', OLD.check_in - 3, OLD.check_out + 4, 'channel_conflict');
  END IF;
  IF NEW.conflict_pending THEN
    PERFORM fn_channel_enqueue(v, 'availability', NEW.check_in - 3, NEW.check_out + 4, 'channel_conflict');
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION fn_channel_turnover_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue_link(l.id, 'availability', NULL, NULL, 'turnover_policy')
     FROM channel_villa_links l WHERE l.organization_id = COALESCE(NEW.organization_id, OLD.organization_id);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION fn_channel_price_rules_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org uuid; r jsonb;
BEGIN
  r := to_jsonb(COALESCE(NEW, OLD));
  org := COALESCE((r->>'organization_id')::uuid,
                  (SELECT organization_id FROM pricing_rule_sets WHERE id = (r->>'rule_set_id')::uuid));
  PERFORM fn_channel_enqueue_link(l.id, 'rates', NULL, NULL, TG_TABLE_NAME)
     FROM channel_villa_links l
    WHERE l.organization_id = org
      AND NOT EXISTS (SELECT 1 FROM channel_outbox x
                       WHERE x.unit_id = l.unit_id AND x.kind = 'rates' AND x.status = 'pending'
                         AND x.reason = TG_TABLE_NAME AND x.created_at = now()); -- once per transaction
  RETURN NULL;
END $$;

-- A night of one villa closed by hand takes that villa out of the count of its type.
CREATE OR REPLACE FUNCTION fn_channel_overrides_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(x.villa_id, 'rates', min(x.stay_date), max(x.stay_date) + 1, 'price_override')
     FROM changed x GROUP BY x.villa_id;
  PERFORM fn_channel_enqueue_types_of(x.villa_id, 'price_override')
     FROM (SELECT DISTINCT villa_id FROM changed WHERE closed) x;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION fn_price_moves_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(x.villa_id, 'rates', min(x.stay_date), max(x.stay_date) + 1, 'autopilot')
     FROM changed x
    WHERE x.state = 'live'
    GROUP BY x.villa_id;
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION fn_price_moves_updated() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(n.villa_id, 'rates', min(n.stay_date), max(n.stay_date) + 1, 'autopilot')
     FROM after_rows n
     JOIN before_rows o ON o.villa_id = n.villa_id AND o.stay_date = n.stay_date
    WHERE (o.state = 'live') IS DISTINCT FROM (n.state = 'live')
       OR (n.state = 'live' AND (o.percent, o.min_stay) IS DISTINCT FROM (n.percent, n.min_stay))
    GROUP BY n.villa_id;
  RETURN NULL;
END $$;

-- What only a type cares about: its villas, its settings, and which bookings may move.
CREATE OR REPLACE FUNCTION fn_sales_type_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb; n jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); END IF;
  IF TG_TABLE_NAME = 'villa_sales_types' THEN
    PERFORM fn_channel_enqueue_type((n->>'id')::uuid, TG_TABLE_NAME);
    IF o->>'lead_villa_id' IS DISTINCT FROM n->>'lead_villa_id' THEN
      PERFORM fn_channel_enqueue_link(l.id, 'rates', NULL, NULL, TG_TABLE_NAME) FROM channel_villa_links l WHERE l.sales_type_id = (n->>'id')::uuid;
    END IF;
  ELSIF TG_TABLE_NAME = 'villa_pool_members' THEN
    PERFORM fn_channel_enqueue_type(t.id, TG_TABLE_NAME) FROM villa_sales_types t
      WHERE t.archived_at IS NULL AND t.villa_pool_id IN ((o->>'pool_id')::uuid, (n->>'pool_id')::uuid);
  ELSIF TG_TABLE_NAME = 'villas' THEN
    PERFORM fn_channel_enqueue_types_of((n->>'id')::uuid, TG_TABLE_NAME);
  ELSE
    PERFORM fn_channel_enqueue_type(x.id, TG_TABLE_NAME)
       FROM (SELECT DISTINCT unnest(ARRAY[(o->>'sales_type_id')::uuid, (n->>'sales_type_id')::uuid]) AS id) x WHERE x.id IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_sales_type_changed ON villa_sales_types;
CREATE TRIGGER trg_sales_type_changed AFTER UPDATE OF villa_pool_id, lead_villa_id, settle_days ON villa_sales_types
  FOR EACH ROW EXECUTE FUNCTION fn_sales_type_changed();
DROP TRIGGER IF EXISTS trg_sales_type_changed ON villa_sales_type_villas;
CREATE TRIGGER trg_sales_type_changed AFTER INSERT OR UPDATE OR DELETE ON villa_sales_type_villas
  FOR EACH ROW EXECUTE FUNCTION fn_sales_type_changed();
DROP TRIGGER IF EXISTS trg_sales_type_changed ON villa_pool_members;
CREATE TRIGGER trg_sales_type_changed AFTER INSERT OR UPDATE OR DELETE ON villa_pool_members
  FOR EACH ROW EXECUTE FUNCTION fn_sales_type_changed();
DROP TRIGGER IF EXISTS trg_sales_type_changed ON villas;
CREATE TRIGGER trg_sales_type_changed AFTER UPDATE OF status ON villas
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION fn_sales_type_changed();
DROP TRIGGER IF EXISTS trg_sales_type_changed ON bookings;
CREATE TRIGGER trg_sales_type_changed AFTER UPDATE OF sales_type_id, villa_pinned_at ON bookings
  FOR EACH ROW WHEN (OLD.sales_type_id IS DISTINCT FROM NEW.sales_type_id OR OLD.villa_pinned_at IS DISTINCT FROM NEW.villa_pinned_at)
  EXECUTE FUNCTION fn_sales_type_changed();
