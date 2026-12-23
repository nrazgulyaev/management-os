-- 0248 Which of our bookings a channel reservation collides with.
-- `conflict_with_reservation_id` points at another CHANNEL reservation, so it cannot hold one of
-- our own bookings: saving such a conflict failed and the channel's booking was lost.
ALTER TABLE channel_reservations
  ADD COLUMN IF NOT EXISTS conflict_with_booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS channel_reservations_conflict_booking_idx
  ON channel_reservations (conflict_with_booking_id) WHERE conflict_with_booking_id IS NOT NULL;
