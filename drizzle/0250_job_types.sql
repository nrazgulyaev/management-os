-- 0250 Job types the app has been using without the database knowing them. Creating the
-- default jobs stopped at the first unknown type, so that job and all after it were missing.
-- Only widens the list; no row changes.
ALTER TABLE job_definitions DROP CONSTRAINT IF EXISTS job_definitions_job_type_check;
ALTER TABLE job_definitions ADD CONSTRAINT job_definitions_job_type_check CHECK (job_type = ANY (ARRAY[
  'calendar_sync', 'preventive_tasks', 'finance_bridge', 'low_stock_scan', 'cleanup',
  'notification_digest', 'notification_delivery', 'ai_summary', 'attachment_cleanup',
  'guest_journey', 'owner_intelligence', 'booking_lifecycle', 'statement_preparer', 'sla_scan']));
