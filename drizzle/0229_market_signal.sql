-- Wave 8 / benchmark #14: external rental-demand signal per Bali area.
-- GLOBAL (not tenant) data — deliberately no org column. One row per
-- (source, area, metric, day); metric='_raw' holds the capped raw payload.
CREATE TABLE IF NOT EXISTS market_signal_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  area text NOT NULL,
  metric text NOT NULL,
  value numeric,
  raw jsonb,
  fetched_on date NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT market_signal_snapshots_uniq UNIQUE (source, area, metric, fetched_on)
);
CREATE INDEX IF NOT EXISTS market_signal_snapshots_area_idx
  ON market_signal_snapshots (source, area, fetched_on DESC);
