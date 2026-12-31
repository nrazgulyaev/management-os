-- 0326: cleaning while somebody lives in the villa.
--   1. An owner who stays in the own villa has a separate rhythm.
--   2. One row per stay and day: the cleaning made for it, the hour the guest chose, or "not today".
-- Additive: no existing row changes.
-- RLS has no policy on purpose: only the server reads this table.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
-- NULL = only when somebody asks, the same as stay_every_days.
ALTER TABLE org_work_norms ADD COLUMN IF NOT EXISTS owner_stay_every_days smallint CHECK (owner_stay_every_days BETWEEN 1 AND 30);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stay_cleanings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  -- Whose stay it is: a guest's booking or an owner's own stay.
  booking_id uuid REFERENCES bookings(id) ON DELETE CASCADE,
  owner_stay_id uuid REFERENCES owner_stay_requests(id) ON DELETE CASCADE,
  day date NOT NULL,
  -- The cleaning after an owner has left; after a guest it comes from the booking rules.
  after_stay boolean NOT NULL DEFAULT false,
  skipped boolean NOT NULL DEFAULT false,
  -- Not before this hour (Bali). NULL = any time.
  from_time time,
  task_id uuid REFERENCES operation_tasks(id) ON DELETE SET NULL,
  -- When the guest or the owner chose; NULL = the plan made the row.
  chosen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(booking_id, owner_stay_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS stay_cleanings_booking_day_uq ON stay_cleanings (booking_id, day) WHERE booking_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS stay_cleanings_owner_day_uq ON stay_cleanings (owner_stay_id, day) WHERE owner_stay_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stay_cleanings_org_day_idx ON stay_cleanings (organization_id, day);
CREATE INDEX IF NOT EXISTS stay_cleanings_task_idx ON stay_cleanings (task_id) WHERE task_id IS NOT NULL;

ALTER TABLE stay_cleanings ENABLE ROW LEVEL SECURITY;
ALTER TABLE stay_cleanings FORCE ROW LEVEL SECURITY;
