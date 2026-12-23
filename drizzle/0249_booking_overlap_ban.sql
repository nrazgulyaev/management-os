-- 0249 The database itself refuses two live bookings of one villa on the same night.
-- The app already checks under a lock; this is the last line of defence for every other path.
-- Check-out day is free: ranges are half-open. Cancelled and no-show bookings do not count.
-- Needs no existing overlaps. Run scripts/data/cancel-overlapping-bookings.ts first.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

DO $$
DECLARE n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_no_overlap') THEN
    RETURN;
  END IF;
  SELECT count(*) INTO n
    FROM bookings a
    JOIN bookings b ON b.villa_id = a.villa_id AND a.id < b.id
     AND daterange(a.check_in, a.check_out, '[)') && daterange(b.check_in, b.check_out, '[)')
   WHERE a.status NOT IN ('cancelled', 'no_show') AND b.status NOT IN ('cancelled', 'no_show');
  IF n > 0 THEN
    RAISE EXCEPTION 'Nothing was changed: % pairs of bookings still overlap. Run: npm run bookings:fix-overlaps', n;
  END IF;
  ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
    EXCLUDE USING gist (villa_id WITH =, daterange(check_in, check_out, '[)') WITH &&)
    WHERE (status NOT IN ('cancelled', 'no_show'));
END $$;
