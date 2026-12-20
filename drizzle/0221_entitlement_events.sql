-- W7: plan-entitlement observations. One row per (org, limit, day, decision):
-- repeated would-block hits in a day bump `hits` instead of inserting.
CREATE TABLE IF NOT EXISTS entitlement_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  limit_code text NOT NULL,
  plan_code text,
  decision text NOT NULL,            -- 'observe_block' | 'block'
  mode text NOT NULL,                -- mode in effect when recorded
  limit_value bigint,
  current_value bigint NOT NULL DEFAULT 0,
  requested bigint NOT NULL DEFAULT 1,
  action text,
  event_day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  hits integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS entitlement_events_org_limit_day_uniq
  ON entitlement_events (organization_id, limit_code, event_day, decision);
CREATE INDEX IF NOT EXISTS entitlement_events_day_idx ON entitlement_events (event_day DESC);
