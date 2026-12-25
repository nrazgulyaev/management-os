-- 0259: the dates behind "free cancellation" and "pay later", and the driver's address.
--   1. Days before check-in until which a guest cancels for free, per villa.
--   2. Days before check-in by which the rest of the price is due, per booking site.
--   3. The villa's address as a local driver reads it.
-- Additive. Empty = nothing is promised, and the pages say what they said before.
SET LOCAL lock_timeout = '5s';

ALTER TABLE villa_listing_profiles
  ADD COLUMN IF NOT EXISTS free_cancel_days integer CHECK (free_cancel_days BETWEEN 0 AND 365),
  ADD COLUMN IF NOT EXISTS driver_address text CHECK (char_length(driver_address) <= 400);

ALTER TABLE org_booking_sites
  ADD COLUMN IF NOT EXISTS balance_due_days integer CHECK (balance_due_days BETWEEN 0 AND 365);
