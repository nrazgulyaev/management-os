-- 0253: guest messages, reviews and automations.
--   1. Messages of booking platforms live in the shared conversations, tied to a booking and a villa.
--   2. A message can wait for its time, carry a translation and say who wrote it.
--   3. Reviews arrive from platforms and are answered from here.
--   4. Automatic answers are allowed per villa and topic; every decision is written down.
--   5. Journey rules can send a message or create a task, not only show a suggestion.
--   6. Cleaning photos are shown to the owner after a person checked them; weekly summary for owners.
-- Additive. Nothing is sent and no screen changes until a company switches a tool on.
SET LOCAL lock_timeout = '5s';

-- 0 ---------------------------------------------------------------------------
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS guest_inbox boolean NOT NULL DEFAULT false;
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS automations boolean NOT NULL DEFAULT false;
ALTER TABLE org_work_tools ADD COLUMN IF NOT EXISTS owner_weekly boolean NOT NULL DEFAULT false;

-- 1 ---------------------------------------------------------------------------
ALTER TABLE conversation_messages DROP CONSTRAINT IF EXISTS conversation_messages_channel_check;
ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_channel_check CHECK (channel IN (
  'whatsapp', 'telegram', 'instagram', 'facebook_messenger', 'email', 'sms', 'internal_note',
  'airbnb', 'booking_com', 'expedia', 'agoda', 'trip_com', 'vrbo', 'hotels_com'));

ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL;
ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS villa_id uuid REFERENCES villas(id) ON DELETE SET NULL;
ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS transport_account_id uuid REFERENCES channel_transport_accounts(id) ON DELETE SET NULL;
ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS external_thread_id text;
-- The platform's booking number on the delivery side: the booking itself can arrive later than the message.
ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS external_booking_id text;
-- What the other side had when we last read the thread, to read only what changed.
ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS external_state text;
CREATE UNIQUE INDEX IF NOT EXISTS conversation_threads_external_unique
  ON conversation_threads (transport_account_id, external_thread_id) WHERE external_thread_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversation_threads_booking_idx ON conversation_threads (booking_id) WHERE booking_id IS NOT NULL;

ALTER TABLE channel_villa_links ADD COLUMN IF NOT EXISTS messages_enabled_at timestamptz;
ALTER TABLE channel_transport_accounts ADD COLUMN IF NOT EXISTS last_messages_at timestamptz;
ALTER TABLE channel_transport_accounts ADD COLUMN IF NOT EXISTS messages_lease_until timestamptz;
ALTER TABLE channel_transport_accounts ADD COLUMN IF NOT EXISTS messages_error text;

-- 2 ---------------------------------------------------------------------------
ALTER TABLE conversation_messages DROP CONSTRAINT IF EXISTS conversation_messages_status_check;
ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_status_check CHECK (status IN (
  'pending', 'sent', 'delivered', 'read', 'failed', 'received', 'scheduled', 'cancelled'));
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS send_after timestamptz;
-- NULL = written by a person (or received).
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS origin text;
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS language text;
-- Incoming: our translation. Outgoing: what the person typed before it was translated for the guest.
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS translated_text text;
ALTER TABLE conversation_messages ADD COLUMN IF NOT EXISTS translated_language text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_messages_origin_check') THEN
    ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_origin_check
      CHECK (origin IS NULL OR origin IN ('automation', 'auto_reply', 'platform'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS conversation_messages_scheduled_idx ON conversation_messages (send_after) WHERE status = 'scheduled';

-- What the outbox row is about, when it is not about nights.
ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS message_id uuid REFERENCES conversation_messages(id) ON DELETE CASCADE;
ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS lease_until timestamptz;

-- 3 ---------------------------------------------------------------------------
ALTER TABLE guest_reviews DROP CONSTRAINT IF EXISTS guest_reviews_source_check;
ALTER TABLE guest_reviews ADD CONSTRAINT guest_reviews_source_check CHECK (source IN (
  'direct', 'airbnb', 'booking_com', 'google', 'internal_survey', 'manual',
  'expedia', 'agoda', 'trip_com', 'vrbo', 'hotels_com'));
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS transport_account_id uuid REFERENCES channel_transport_accounts(id) ON DELETE SET NULL;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS external_booking_code text;
-- [{category, score}] on the platform's ten-point scale, as it came.
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS scores jsonb;
-- Airbnb hides a review until the host has reviewed the guest too.
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS platform_hidden boolean NOT NULL DEFAULT false;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS received_at timestamptz;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS reply_status text NOT NULL DEFAULT 'none';
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS reply_draft text;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS reply_error text;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS replied_at timestamptz;
ALTER TABLE guest_reviews ADD COLUMN IF NOT EXISTS replied_by uuid REFERENCES app_users(id) ON DELETE SET NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_reviews_reply_status_check') THEN
    ALTER TABLE guest_reviews ADD CONSTRAINT guest_reviews_reply_status_check
      CHECK (reply_status IN ('none', 'sending', 'sent', 'failed'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS guest_reviews_external_unique
  ON guest_reviews (transport_account_id, external_review_id) WHERE transport_account_id IS NOT NULL AND external_review_id IS NOT NULL;
ALTER TABLE channel_outbox ADD COLUMN IF NOT EXISTS review_id uuid REFERENCES guest_reviews(id) ON DELETE CASCADE;

ALTER TABLE channel_alerts DROP CONSTRAINT IF EXISTS channel_alerts_kind_check;
ALTER TABLE channel_alerts ADD CONSTRAINT channel_alerts_kind_check CHECK (kind IN (
  'sending_stuck', 'rejected', 'double_booking', 'disconnected', 'unmapped_booking', 'no_prices', 'booking_failed', 'drift',
  'message_failed', 'messages_off'));

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS org_messaging_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  -- The master switch. On only when a person turns it on; topics are allowed per villa below.
  auto_replies_on boolean NOT NULL DEFAULT false,
  -- The language the team reads.
  team_language text NOT NULL DEFAULT 'en',
  updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The existing rules table also holds "answer this topic for this villa from its facts".
ALTER TABLE auto_response_rules DROP CONSTRAINT IF EXISTS auto_response_rules_trigger_type_check;
ALTER TABLE auto_response_rules ADD CONSTRAINT auto_response_rules_trigger_type_check
  CHECK (trigger_type IN ('keyword', 'first_message', 'after_hours', 'no_response_timeout', 'topic'));
ALTER TABLE auto_response_rules DROP CONSTRAINT IF EXISTS auto_response_rules_action_type_check;
ALTER TABLE auto_response_rules ADD CONSTRAINT auto_response_rules_action_type_check
  CHECK (action_type IN ('send_template', 'send_text', 'assign_to_user', 'add_tag', 'answer_from_facts'));
ALTER TABLE auto_response_rules ADD COLUMN IF NOT EXISTS villa_id uuid REFERENCES villas(id) ON DELETE CASCADE;
ALTER TABLE auto_response_rules ADD COLUMN IF NOT EXISTS topic text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auto_response_rules_topic_check') THEN
    ALTER TABLE auto_response_rules ADD CONSTRAINT auto_response_rules_topic_check CHECK (
      (trigger_type = 'topic') = (topic IS NOT NULL AND villa_id IS NOT NULL)
      AND (topic IS NULL OR topic IN ('wifi', 'address', 'times', 'parking')));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS auto_response_rules_villa_topic_unique
  ON auto_response_rules (organization_id, villa_id, topic) WHERE trigger_type = 'topic';

-- One row per guest message that was looked at: what was decided and why.
CREATE TABLE IF NOT EXISTS auto_reply_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  inbound_message_id uuid NOT NULL UNIQUE REFERENCES conversation_messages(id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES conversation_threads(id) ON DELETE CASCADE,
  villa_id uuid REFERENCES villas(id) ON DELETE SET NULL,
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  topic text,
  decision text NOT NULL CHECK (decision IN ('answered', 'to_person')),
  reason text NOT NULL,
  -- Labels of the facts used. Never the password itself.
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  reply_message_id uuid REFERENCES conversation_messages(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auto_reply_decisions_org_idx ON auto_reply_decisions (organization_id, created_at DESC);

-- 5 ---------------------------------------------------------------------------
-- 'suggestion' is what every existing rule does.
ALTER TABLE guest_journey_rules ADD COLUMN IF NOT EXISTS action_type text NOT NULL DEFAULT 'suggestion';
-- send_message: {template_code | text, channel?}. create_task: {category, title, priority, assignee}. notify_team: {title}.
ALTER TABLE guest_journey_rules ADD COLUMN IF NOT EXISTS action_json jsonb;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guest_journey_rules_action_check') THEN
    ALTER TABLE guest_journey_rules ADD CONSTRAINT guest_journey_rules_action_check
      CHECK (action_type IN ('suggestion', 'send_message', 'create_task', 'notify_team')
             AND (action_type = 'suggestion' OR action_json IS NOT NULL));
  END IF;
END $$;
ALTER TABLE guest_journey_rules DROP CONSTRAINT IF EXISTS guest_journey_rules_status_check;
ALTER TABLE guest_journey_rules ADD CONSTRAINT guest_journey_rules_status_check
  CHECK (status IN ('draft', 'active', 'paused', 'archived'));
ALTER TABLE guest_journey_rules DROP CONSTRAINT IF EXISTS guest_journey_rules_anchor_check;
ALTER TABLE guest_journey_rules ADD CONSTRAINT guest_journey_rules_anchor_check CHECK (trigger_anchor IN (
  'booking_created', 'check_in', 'check_out', 'stay_token_issued', 'guest_arrived', 'guest_checked_out',
  'booking_cancelled', 'cleaning_done', 'review_received'));
-- A rule acts only on what happens after it was switched on.
ALTER TABLE guest_journey_rules ADD COLUMN IF NOT EXISTS activated_at timestamptz;
ALTER TABLE guest_journey_runs ADD COLUMN IF NOT EXISTS message_id uuid REFERENCES conversation_messages(id) ON DELETE SET NULL;
ALTER TABLE guest_journey_runs ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES operation_tasks(id) ON DELETE SET NULL;

-- 6 ---------------------------------------------------------------------------
ALTER TABLE task_attachments ADD COLUMN IF NOT EXISTS owner_shared_at timestamptz;
ALTER TABLE task_attachments ADD COLUMN IF NOT EXISTS owner_shared_by uuid REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE owner_notification_prefs ADD COLUMN IF NOT EXISTS weekly_summary boolean NOT NULL DEFAULT true;
ALTER TABLE owner_notification_prefs ADD COLUMN IF NOT EXISTS language text;

CREATE TABLE IF NOT EXISTS owner_weekly_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  -- Monday of the week it tells about.
  week_start date NOT NULL,
  language text NOT NULL,
  content jsonb NOT NULL,
  email_status text NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed', 'off')),
  whatsapp_status text NOT NULL DEFAULT 'pending' CHECK (whatsapp_status IN ('pending', 'sent', 'failed', 'off')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (owner_id, week_start)
);
CREATE INDEX IF NOT EXISTS owner_weekly_summaries_org_idx ON owner_weekly_summaries (organization_id, week_start DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['org_messaging_settings', 'auto_reply_decisions', 'owner_weekly_summaries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I FOR SELECT USING (public.is_in_user_organization(organization_id))', t);
  END LOOP;
END $$;
