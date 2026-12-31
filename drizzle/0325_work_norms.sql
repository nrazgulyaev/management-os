-- 0325: how much one person does in a day, and when each person is off.
--   1. Norms of a company: hours, ways between villas, length of a cleaning by bedrooms, visits a day.
--   2. Days off and time away of the people who clean villas and look after pools and gardens.
-- Additive: no existing row changes. A company without a row works by the defaults in the code.
-- RLS has no policy on purpose: only the server reads these tables.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_work_norms (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  opens time NOT NULL DEFAULT '08:00',
  closes time NOT NULL DEFAULT '16:00',
  break_minutes smallint NOT NULL DEFAULT 60 CHECK (break_minutes BETWEEN 0 AND 180),
  -- From one villa to the next: inside a complex, and to another complex.
  walk_minutes smallint NOT NULL DEFAULT 10 CHECK (walk_minutes BETWEEN 0 AND 120),
  drive_minutes smallint NOT NULL DEFAULT 25 CHECK (drive_minutes BETWEEN 0 AND 180),
  -- Villas of 1, 2, 3, and 4 or more bedrooms.
  checkout_minutes smallint[] NOT NULL DEFAULT '{90,120,180,240}' CHECK (cardinality(checkout_minutes) = 4 AND 15 <= ALL (checkout_minutes) AND 480 >= ALL (checkout_minutes)),
  stay_minutes smallint[] NOT NULL DEFAULT '{45,60,90,120}' CHECK (cardinality(stay_minutes) = 4 AND 15 <= ALL (stay_minutes) AND 480 >= ALL (stay_minutes)),
  -- NULL = villas are not cleaned during a stay unless somebody asks.
  stay_every_days smallint CHECK (stay_every_days BETWEEN 1 AND 30),
  -- The most one person does in a day.
  cleanings_per_day smallint NOT NULL DEFAULT 4 CHECK (cleanings_per_day BETWEEN 1 AND 20),
  pool_per_day smallint NOT NULL DEFAULT 4 CHECK (pool_per_day BETWEEN 1 AND 20),
  garden_per_day smallint NOT NULL DEFAULT 3 CHECK (garden_per_day BETWEEN 1 AND 20),
  ac_per_day smallint NOT NULL DEFAULT 3 CHECK (ac_per_day BETWEEN 1 AND 20),
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (closes > opens)
);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_days_off (
  user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  -- 0 = Sunday ... 6 = Saturday.
  weekdays smallint[] NOT NULL DEFAULT '{}' CHECK (weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  -- Holiday or sick leave, both days included.
  away_from date,
  away_to date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((away_from IS NULL) = (away_to IS NULL) AND away_to >= away_from)
);
CREATE INDEX IF NOT EXISTS staff_days_off_org_idx ON staff_days_off (organization_id);

ALTER TABLE org_work_norms ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_work_norms FORCE ROW LEVEL SECURITY;
ALTER TABLE staff_days_off ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_days_off FORCE ROW LEVEL SECURITY;
