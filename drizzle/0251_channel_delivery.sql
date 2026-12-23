-- 0251 Live channels: delivery account, villa listing, outbox, incoming changes, alerts, listing card.
-- Additive. Nothing is sent anywhere until a company has a delivery account and a villa is switched to live.

-- Give up quickly instead of queueing behind live bookings; the whole file is one transaction, run it again then.
SET LOCAL lock_timeout = '5s';

-- 1. The company's account at the delivery service. Its name is shown to administrators only.
CREATE TABLE IF NOT EXISTS channel_transport_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('channex')),
  environment text NOT NULL CHECK (environment IN ('staging', 'production')),
  credentials jsonb NOT NULL,
  key_fingerprint text UNIQUE, -- two companies may not share one key
  external_group_id text,
  webhook_secret jsonb,
  external_webhook_id text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error', 'disabled')),
  last_error text,
  last_checked_at timestamptz,
  last_feed_at timestamptz,
  feed_signal_at timestamptz, -- a webhook said there is something new
  feed_lease_until timestamptz,
  sending_stopped_at timestamptz,
  sending_stopped_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. One listing per villa at the delivery service. Availability belongs to the villa, not to a channel.
CREATE TABLE IF NOT EXISTS channel_villa_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL UNIQUE REFERENCES villas(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES channel_transport_accounts(id) ON DELETE CASCADE,
  external_property_id text NOT NULL,
  external_room_type_id text NOT NULL,
  currency text NOT NULL,
  mode text NOT NULL DEFAULT 'observe' CHECK (mode IN ('observe', 'live')),
  went_live_at timestamptz,
  went_live_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  sending_stopped_at timestamptz,
  sending_stopped_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  lease_token uuid,
  lease_until timestamptz,
  last_sent_at timestamptz,
  last_reconciled_at timestamptz,
  last_drift_count integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, external_property_id)
);
CREATE INDEX IF NOT EXISTS channel_villa_links_org_idx ON channel_villa_links (organization_id);

-- 3. A channel of a villa that goes through the delivery service.
ALTER TABLE channel_connections
  ADD COLUMN IF NOT EXISTS transport_account_id uuid REFERENCES channel_transport_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS external_channel_id text,
  ADD COLUMN IF NOT EXISTS external_rate_plan_id text,
  ADD COLUMN IF NOT EXISTS platform_listing jsonb, -- the listing a person chose; linked on going live
  ADD COLUMN IF NOT EXISTS prices_stopped_at timestamptz,
  ADD COLUMN IF NOT EXISTS prices_stopped_by uuid REFERENCES app_users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS channel_connections_transport_idx
  ON channel_connections (transport_account_id, villa_id) WHERE transport_account_id IS NOT NULL;

-- 4. What has to be sent. A row says WHICH dates changed, never the value: values are worked out when sending.
CREATE TABLE IF NOT EXISTS channel_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version bigint GENERATED ALWAYS AS IDENTITY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  channel text,
  kind text NOT NULL CHECK (kind IN ('availability', 'rates', 'restrictions', 'message', 'review_reply', 'content')),
  date_from date,
  date_to date, -- not included
  merge_key text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'observed', 'needs_person', 'dropped')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  last_error_code text,
  external_task_id text,
  correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  batch_id uuid,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK (date_to IS NULL OR date_from < date_to)
);
CREATE INDEX IF NOT EXISTS channel_outbox_due_idx ON channel_outbox (next_attempt_at, villa_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS channel_outbox_org_idx ON channel_outbox (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS channel_outbox_attention_idx ON channel_outbox (organization_id, villa_id) WHERE status = 'needs_person';

-- 5. Booking changes as they came, stored before anything else happens to them.
CREATE TABLE IF NOT EXISTS channel_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES channel_transport_accounts(id) ON DELETE CASCADE,
  external_revision_id text NOT NULL,
  external_booking_id text NOT NULL,
  external_property_id text,
  channel text,
  villa_id uuid REFERENCES villas(id) ON DELETE SET NULL,
  revised_at timestamptz NOT NULL,
  payload jsonb,
  state text NOT NULL DEFAULT 'received' CHECK (state IN ('received', 'applied', 'superseded', 'unmapped', 'failed')),
  outcome text,
  channel_reservation_id uuid REFERENCES channel_reservations(id) ON DELETE SET NULL,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  received_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  applied_at timestamptz,
  UNIQUE (account_id, external_revision_id)
);
CREATE INDEX IF NOT EXISTS channel_revisions_open_idx ON channel_revisions (account_id, revised_at) WHERE state IN ('received', 'failed', 'unmapped');
CREATE INDEX IF NOT EXISTS channel_revisions_booking_idx ON channel_revisions (account_id, external_booking_id, revised_at);
CREATE INDEX IF NOT EXISTS channel_revisions_org_idx ON channel_revisions (organization_id, received_at DESC);

-- 6. What a person has to look at. One open alert per problem.
CREATE TABLE IF NOT EXISTS channel_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid REFERENCES villas(id) ON DELETE CASCADE,
  channel text,
  kind text NOT NULL CHECK (kind IN ('sending_stuck', 'rejected', 'double_booking', 'disconnected', 'unmapped_booking', 'no_prices', 'booking_failed', 'drift')),
  dedupe_key text NOT NULL,
  title text NOT NULL,
  detail text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  notified_at timestamptz,
  resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS channel_alerts_open_unique ON channel_alerts (organization_id, dedupe_key) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS channel_alerts_org_idx ON channel_alerts (organization_id, opened_at DESC);

-- 7. The listing card: what a platform shows about the villa. Photos stay in villa_photos.
CREATE TABLE IF NOT EXISTS villa_listing_profiles (
  villa_id uuid PRIMARY KEY REFERENCES villas(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title text,
  summary text,
  description text,
  amenities text[] NOT NULL DEFAULT '{}',
  max_guests integer CHECK (max_guests > 0),
  beds jsonb NOT NULL DEFAULT '[]'::jsonb,
  house_rules text,
  check_in_from time,
  check_out_until time,
  cancellation_policy text CHECK (cancellation_policy IN ('flexible', 'moderate', 'firm', 'strict', 'non_refundable')),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS villa_listing_profiles_org_idx ON villa_listing_profiles (organization_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['channel_transport_accounts', 'channel_villa_links', 'channel_outbox',
                           'channel_revisions', 'channel_alerts', 'villa_listing_profiles'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
-- Keys and the raw booking changes are read by the server only, never through the public data API.
DROP POLICY IF EXISTS org_isolation ON channel_transport_accounts;
DROP POLICY IF EXISTS org_isolation ON channel_revisions;

-- 8. Whatever changes a villa's nights or prices puts a row in the outbox, in the same transaction.
--    Done here and not in the app, so that no code path can forget it.
CREATE OR REPLACE FUNCTION fn_channel_enqueue(p_villa uuid, p_kind text, p_from date, p_to date, p_reason text, p_channel text DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO channel_outbox (organization_id, villa_id, channel, kind, date_from, date_to, merge_key, reason)
  SELECT l.organization_id, l.villa_id, p_channel, p_kind, d.f, d.t,
         l.villa_id || ':' || p_kind || ':' || COALESCE(p_channel, '*'), p_reason
    FROM channel_villa_links l
    CROSS JOIN LATERAL (
      SELECT GREATEST(COALESCE(p_from, '-infinity'::date), (now() AT TIME ZONE 'Asia/Makassar')::date) AS f,
             LEAST(COALESCE(p_to, 'infinity'::date), (now() AT TIME ZONE 'Asia/Makassar')::date + 500) AS t
    ) d
   WHERE l.villa_id = p_villa AND d.f < d.t
$$;

-- Three nights either side: the cleaning policy can close nights next to a stay.
CREATE OR REPLACE FUNCTION fn_channel_occupancy_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb; n jsonb; a text; b text; ov uuid; nv uuid; of date; ot date; nf date; nt date;
BEGIN
  a := TG_ARGV[0]; b := TG_ARGV[1];
  IF TG_OP <> 'INSERT' THEN o := to_jsonb(OLD); ov := (o->>'villa_id')::uuid; of := (o->>a)::timestamptz::date; ot := (o->>b)::timestamptz::date; END IF;
  IF TG_OP <> 'DELETE' THEN n := to_jsonb(NEW); nv := (n->>'villa_id')::uuid; nf := (n->>a)::timestamptz::date; nt := (n->>b)::timestamptz::date; END IF;
  IF TG_OP = 'UPDATE' AND ov = nv AND of = nf AND ot = nt AND (o->>'status') IS NOT DISTINCT FROM (n->>'status') THEN
    RETURN NULL;
  END IF;
  IF ov IS NOT NULL THEN PERFORM fn_channel_enqueue(ov, 'availability', of - 3, ot + 4, TG_TABLE_NAME); END IF;
  IF nv IS NOT NULL AND (ov, of, ot) IS DISTINCT FROM (nv, nf, nt) THEN
    PERFORM fn_channel_enqueue(nv, 'availability', nf - 3, nt + 4, TG_TABLE_NAME);
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_channel_outbox ON bookings;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR DELETE OR UPDATE OF villa_id, check_in, check_out, status ON bookings
  FOR EACH ROW EXECUTE FUNCTION fn_channel_occupancy_changed('check_in', 'check_out');
DROP TRIGGER IF EXISTS trg_channel_outbox ON direct_booking_holds;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR DELETE OR UPDATE OF villa_id, check_in, check_out, status ON direct_booking_holds
  FOR EACH ROW EXECUTE FUNCTION fn_channel_occupancy_changed('check_in', 'check_out');
DROP TRIGGER IF EXISTS trg_channel_outbox ON villa_calendar_blocks;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR DELETE OR UPDATE OF villa_id, starts_at, ends_at, status ON villa_calendar_blocks
  FOR EACH ROW EXECUTE FUNCTION fn_channel_occupancy_changed('starts_at', 'ends_at');
DROP TRIGGER IF EXISTS trg_channel_outbox ON owner_stay_requests;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR DELETE OR UPDATE OF villa_id, requested_start, requested_end, status ON owner_stay_requests
  FOR EACH ROW EXECUTE FUNCTION fn_channel_occupancy_changed('requested_start', 'requested_end');

-- A channel booking that collides still has a guest behind it: its nights close everywhere.
CREATE OR REPLACE FUNCTION fn_channel_conflict_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  IF TG_OP = 'INSERT' AND NOT NEW.conflict_pending THEN RETURN NULL; END IF;
  SELECT villa_id INTO v FROM channel_connections WHERE id = NEW.channel_connection_id;
  IF TG_OP = 'UPDATE' AND OLD.conflict_pending THEN
    PERFORM fn_channel_enqueue(v, 'availability', OLD.check_in - 3, OLD.check_out + 4, 'channel_conflict');
  END IF;
  IF NEW.conflict_pending THEN
    PERFORM fn_channel_enqueue(v, 'availability', NEW.check_in - 3, NEW.check_out + 4, 'channel_conflict');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_channel_outbox ON channel_reservations;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR UPDATE OF conflict_pending, check_in, check_out ON channel_reservations
  FOR EACH ROW EXECUTE FUNCTION fn_channel_conflict_changed();

CREATE OR REPLACE FUNCTION fn_channel_turnover_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(l.villa_id, 'availability', NULL, NULL, 'turnover_policy')
     FROM channel_villa_links l WHERE l.organization_id = COALESCE(NEW.organization_id, OLD.organization_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_channel_outbox ON org_turnover_policy;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR UPDATE OR DELETE ON org_turnover_policy
  FOR EACH ROW EXECUTE FUNCTION fn_channel_turnover_changed();

CREATE OR REPLACE FUNCTION fn_channel_override_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM fn_channel_enqueue(OLD.villa_id, 'rates', OLD.stay_date, OLD.stay_date + 1, 'price_override'); END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (OLD.villa_id, OLD.stay_date) IS DISTINCT FROM (NEW.villa_id, NEW.stay_date)) THEN
    PERFORM fn_channel_enqueue(NEW.villa_id, 'rates', NEW.stay_date, NEW.stay_date + 1, 'price_override');
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_channel_outbox ON villa_rate_overrides;
CREATE TRIGGER trg_channel_outbox AFTER INSERT OR UPDATE OR DELETE ON villa_rate_overrides
  FOR EACH ROW EXECUTE FUNCTION fn_channel_override_changed();

-- A price rule can reach any villa of the company, so all of its connected villas are looked at again.
CREATE OR REPLACE FUNCTION fn_channel_price_rules_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org uuid; r jsonb;
BEGIN
  r := to_jsonb(COALESCE(NEW, OLD));
  org := COALESCE((r->>'organization_id')::uuid,
                  (SELECT organization_id FROM pricing_rule_sets WHERE id = (r->>'rule_set_id')::uuid));
  PERFORM fn_channel_enqueue(l.villa_id, 'rates', NULL, NULL, TG_TABLE_NAME)
     FROM channel_villa_links l
    WHERE l.organization_id = org
      AND NOT EXISTS (SELECT 1 FROM channel_outbox x
                       WHERE x.villa_id = l.villa_id AND x.kind = 'rates' AND x.status = 'pending'
                         AND x.reason = TG_TABLE_NAME AND x.created_at = now()); -- once per transaction
  RETURN NULL;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pricing_rule_sets', 'pricing_day_of_week_rules', 'pricing_occupancy_rules',
                           'pricing_close_out_rules', 'pricing_channel_rules', 'pricing_min_stay_rules', 'pricing_stop_sell_rules'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_channel_outbox ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_channel_outbox AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fn_channel_price_rules_changed()', t);
  END LOOP;
END $$;
