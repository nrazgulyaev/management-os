-- 0270: price scenarios, minute by minute price control, the pricing assistant, competitor prices.
--   1. One row of settings per company. No row = off.
--   2. Scenarios: when a night looks like this, do that with its price.
--   3. What the scenarios came to for each villa and night. Only state 'live' changes a price.
--   4. What was changed and when.
--   5. Reviews of the assistant and the edits it proposes.
--   6. Competitors and their prices.
-- Additive. Nobody's price changes until a person switches the autopilot to 'auto'.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pricing_autopilots (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  -- suggest = work everything out, change nothing.
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'suggest', 'auto')),
  -- Percent away from the price by the rules, and percent per day.
  max_change smallint NOT NULL DEFAULT 25 CHECK (max_change BETWEEN 1 AND 60),
  max_daily smallint NOT NULL DEFAULT 10 CHECK (max_daily BETWEEN 1 AND 60),
  -- The assistant may put its own edits of scenarios in place.
  ai_applies boolean NOT NULL DEFAULT false,
  ai_every_hours smallint NOT NULL DEFAULT 6 CHECK (ai_every_hours BETWEEN 1 AND 168),
  -- What the company wants the assistant to know, in its own words.
  instructions text NOT NULL DEFAULT '',
  last_run_at timestamptz,
  last_run_note text,
  last_ai_at timestamptz,
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pricing_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_on boolean NOT NULL DEFAULT true,
  -- NULL = every villa.
  villa_ids uuid[],
  conditions jsonb NOT NULL,
  effect jsonb NOT NULL,
  source text NOT NULL DEFAULT 'person' CHECK (source IN ('person', 'ai')),
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX IF NOT EXISTS pricing_scenarios_org_idx ON pricing_scenarios (organization_id) WHERE archived_at IS NULL;

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS villa_price_moves (
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  stay_date date NOT NULL,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- live = part of the price; idea = shown only; kept = was live, stays for the results.
  state text NOT NULL CHECK (state IN ('live', 'idea', 'kept')),
  percent smallint NOT NULL,
  min_stay smallint CHECK (min_stay > 0),
  -- [{id, name, percent}] of the scenarios that fired.
  reasons jsonb NOT NULL,
  held text CHECK (held IN ('total', 'daily')),
  -- Direct price of the night by the rules, and with the move.
  rule_minor bigint NOT NULL,
  price_minor bigint NOT NULL,
  currency text NOT NULL,
  -- Where the percent stood when the Bali day began: the daily limit counts from here.
  day date NOT NULL,
  day_start smallint NOT NULL,
  since_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (villa_id, stay_date)
);
CREATE INDEX IF NOT EXISTS villa_price_moves_org_idx ON villa_price_moves (organization_id, stay_date);

CREATE OR REPLACE FUNCTION fn_price_moves_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(x.villa_id, 'rates', min(x.stay_date), max(x.stay_date) + 1, 'autopilot')
     FROM changed x JOIN channel_villa_links l ON l.villa_id = x.villa_id
    WHERE x.state = 'live'
    GROUP BY x.villa_id;
  RETURN NULL;
END $$;
-- An update only matters to a channel when the price or the minimum stay moves.
CREATE OR REPLACE FUNCTION fn_price_moves_updated() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM fn_channel_enqueue(n.villa_id, 'rates', min(n.stay_date), max(n.stay_date) + 1, 'autopilot')
     FROM after_rows n
     JOIN before_rows o ON o.villa_id = n.villa_id AND o.stay_date = n.stay_date
     JOIN channel_villa_links l ON l.villa_id = n.villa_id
    WHERE (o.state = 'live') IS DISTINCT FROM (n.state = 'live')
       OR (n.state = 'live' AND (o.percent, o.min_stay) IS DISTINCT FROM (n.percent, n.min_stay))
    GROUP BY n.villa_id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_channel_outbox_ins ON villa_price_moves;
DROP TRIGGER IF EXISTS trg_channel_outbox_upd ON villa_price_moves;
DROP TRIGGER IF EXISTS trg_channel_outbox_del ON villa_price_moves;
CREATE TRIGGER trg_channel_outbox_ins AFTER INSERT ON villa_price_moves
  REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION fn_price_moves_changed();
CREATE TRIGGER trg_channel_outbox_upd AFTER UPDATE ON villa_price_moves
  REFERENCING OLD TABLE AS before_rows NEW TABLE AS after_rows FOR EACH STATEMENT EXECUTE FUNCTION fn_price_moves_updated();
CREATE TRIGGER trg_channel_outbox_del AFTER DELETE ON villa_price_moves
  REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION fn_price_moves_changed();

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pricing_autopilot_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('nights', 'scenario', 'settings')),
  summary text NOT NULL,
  -- nights: [{v, d, a, b}] = villa, date, percent before and after.
  items jsonb NOT NULL DEFAULT '[]',
  by_ai boolean NOT NULL DEFAULT false,
  actor_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pricing_autopilot_log_org_idx ON pricing_autopilot_log (organization_id, created_at DESC);

-- 5 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pricing_ai_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- What a person asked; NULL = a review by schedule.
  request text,
  summary text NOT NULL,
  findings jsonb NOT NULL DEFAULT '[]',
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pricing_ai_notes_org_idx ON pricing_ai_notes (organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pricing_ai_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES pricing_ai_notes(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('create', 'change', 'pause')),
  scenario_id uuid REFERENCES pricing_scenarios(id) ON DELETE CASCADE,
  -- The scenario as proposed; NULL for a pause. before = as it was, for undo.
  scenario jsonb,
  before jsonb,
  why text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'declined', 'undone', 'replaced')),
  decided_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (action = 'create' OR scenario_id IS NOT NULL),
  CHECK ((action = 'pause') = (scenario IS NULL))
);
CREATE INDEX IF NOT EXISTS pricing_ai_proposals_org_idx ON pricing_ai_proposals (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pricing_ai_proposals_note_idx ON pricing_ai_proposals (note_id);

-- 6 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pricing_competitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text,
  bedrooms smallint CHECK (bedrooms BETWEEN 0 AND 50),
  -- Number of the Airbnb listing; with a data key its prices are read every day.
  listing_id text CHECK (listing_id ~ '^[0-9]{4,25}$'),
  -- Which of our villas it competes with; NULL = all.
  villa_ids uuid[],
  checked_at timestamptz,
  check_error text,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX IF NOT EXISTS pricing_competitors_org_idx ON pricing_competitors (organization_id) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS pricing_competitor_rates (
  competitor_id uuid NOT NULL REFERENCES pricing_competitors(id) ON DELETE CASCADE,
  stay_date date NOT NULL,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  price_minor bigint NOT NULL CHECK (price_minor > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  source text NOT NULL CHECK (source IN ('typed', 'airroi')),
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (competitor_id, stay_date)
);
CREATE INDEX IF NOT EXISTS pricing_competitor_rates_org_idx ON pricing_competitor_rates (organization_id, stay_date);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pricing_autopilots', 'pricing_scenarios', 'villa_price_moves', 'pricing_autopilot_log',
                           'pricing_ai_notes', 'pricing_ai_proposals', 'pricing_competitors', 'pricing_competitor_rates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
