-- 0275: calendar links (iCal) are read every 5 minutes instead of every 3 hours.
-- 180 was the default, not a choice; other values stay. Safe before or after the deploy.
SET LOCAL lock_timeout = '5s';

ALTER TABLE channel_calendar_feeds ALTER COLUMN sync_interval_minutes SET DEFAULT 5;
UPDATE channel_calendar_feeds SET sync_interval_minutes = 5 WHERE sync_interval_minutes = 180;
