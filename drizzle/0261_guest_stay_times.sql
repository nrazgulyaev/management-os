-- 0261: the hour a guest arrives and leaves.
--   1. booking_stay_events also holds the told arrival time and the questions asked.
--      source_message_id: the guest's message a time was read from, or our question.
--   2. conversation_messages.stay_time_read_at: this message was looked at once.
--   3. org_messaging_settings.read_stay_times: read times out of every guest message.
--      Off by default. Answers to a question we asked are read either way.
-- Additive. Apply before deploying the code that writes these values.
SET LOCAL lock_timeout = '5s';

ALTER TABLE booking_stay_events DROP CONSTRAINT IF EXISTS booking_stay_events_event_type_check;
ALTER TABLE booking_stay_events ADD CONSTRAINT booking_stay_events_event_type_check
  CHECK (event_type IN (
    'pre_arrival','arrival_due','checked_in','in_house','checkout_due',
    'expected_arrival_updated','expected_checkout_updated','arrival_time_asked','checkout_time_asked',
    'checked_out','no_show','cancelled'
  ));

ALTER TABLE booking_stay_events
  ADD COLUMN IF NOT EXISTS source_message_id uuid REFERENCES conversation_messages(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS booking_stay_events_source_message_idx
  ON booking_stay_events (source_message_id, event_type) WHERE source_message_id IS NOT NULL;

ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS stay_time_read_at timestamptz;

ALTER TABLE org_messaging_settings ADD COLUMN IF NOT EXISTS read_stay_times boolean NOT NULL DEFAULT false;
