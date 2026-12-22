-- Bookings of one villa that share at least one night. Read only.
-- Must return no rows before an overlap ban (btree_gist + EXCLUDE) can be added:
-- the database refuses to create the ban while such pairs exist.
SELECT o.code        AS company,
       v.unit_code   AS villa,
       a.booking_code AS booking_a, a.status AS a_status, a.check_in AS a_in, a.check_out AS a_out,
       b.booking_code AS booking_b, b.status AS b_status, b.check_in AS b_in, b.check_out AS b_out
  FROM bookings a
  JOIN bookings b
    ON b.villa_id = a.villa_id
   AND a.id < b.id
   AND daterange(a.check_in, a.check_out, '[)') && daterange(b.check_in, b.check_out, '[)')
  JOIN villas v ON v.id = a.villa_id
  LEFT JOIN organizations o ON o.id = a.organization_id
 WHERE a.status NOT IN ('cancelled', 'no_show')
   AND b.status NOT IN ('cancelled', 'no_show')
 ORDER BY v.unit_code, a.check_in;
