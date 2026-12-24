-- 0258: a group chooses a villa together on the company's booking site.
--   1. A trip: a secret link, dates and guests everyone sees.
--   2. People who joined by name, on their own device. No account, no contact details.
--   3. Villas under discussion, likes and comments.
-- Additive. Reachable only while the company's booking site is on.
-- RLS has no policy on purpose: these are private talks of guests, read only by the server.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS booking_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  check_in date,
  check_out date,
  guests integer NOT NULL DEFAULT 2 CHECK (guests BETWEEN 1 AND 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Moves on every change, so open pages know when to reload.
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- After this day the trip and everything in it is deleted.
  expires_at timestamptz NOT NULL,
  CHECK ((check_in IS NULL) = (check_out IS NULL)),
  CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS booking_trips_org_idx ON booking_trips (organization_id);
CREATE INDEX IF NOT EXISTS booking_trips_expires_idx ON booking_trips (expires_at);

-- 2 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS booking_trip_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES booking_trips(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  -- The device keeps the secret in a cookie; only its hash is here.
  secret_hash text NOT NULL,
  is_owner boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_trip_members_trip_idx ON booking_trip_members (trip_id);

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS booking_trip_villas (
  trip_id uuid NOT NULL REFERENCES booking_trips(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES villas(id) ON DELETE CASCADE,
  added_by uuid REFERENCES booking_trip_members(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trip_id, villa_id)
);

CREATE TABLE IF NOT EXISTS booking_trip_likes (
  trip_id uuid NOT NULL,
  villa_id uuid NOT NULL,
  member_id uuid NOT NULL REFERENCES booking_trip_members(id) ON DELETE CASCADE,
  PRIMARY KEY (trip_id, villa_id, member_id),
  FOREIGN KEY (trip_id, villa_id) REFERENCES booking_trip_villas(trip_id, villa_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS booking_trip_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES booking_trips(id) ON DELETE CASCADE,
  -- NULL = about the trip as a whole.
  villa_id uuid,
  member_id uuid NOT NULL REFERENCES booking_trip_members(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (trip_id, villa_id) REFERENCES booking_trip_villas(trip_id, villa_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS booking_trip_comments_trip_idx ON booking_trip_comments (trip_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['booking_trips', 'booking_trip_members', 'booking_trip_villas', 'booking_trip_likes', 'booking_trip_comments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
