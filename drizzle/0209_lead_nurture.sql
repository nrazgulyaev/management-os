-- Dev OS sales wave 3c: lead nurture sequences + speed-to-lead SLA.
--
-- 1. Data fix: createLead never stamped contact_roles.organization_id, so
--    leads created since the tenancy migrations were invisible in the
--    org-scoped pipeline. Backfill from the lead's project (the only safe
--    anchor), then the contact from its roles when they agree on one org.
-- 2. contacts: marketing opt-out (unsubscribe link, WhatsApp STOP, manual).
-- 3. nurture_sequences / nurture_steps / nurture_enrollments / nurture_sends.
-- 4. lead_sla_settings / lead_sla_alerts.
-- Idempotent.

-- 1 ---------------------------------------------------------------------------
UPDATE public.contact_roles r
   SET organization_id = p.organization_id
  FROM public.projects p
 WHERE r.organization_id IS NULL
   AND r.scope_project_id = p.id
   AND p.organization_id IS NOT NULL;

UPDATE public.contacts c
   SET organization_id = s.org
  FROM (
    SELECT contact_id, (array_agg(DISTINCT organization_id))[1] AS org
      FROM public.contact_roles
     WHERE organization_id IS NOT NULL
     GROUP BY contact_id
    HAVING count(DISTINCT organization_id) = 1
  ) s
 WHERE c.organization_id IS NULL
   AND c.id = s.contact_id;

-- 2 ---------------------------------------------------------------------------
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS marketing_opt_out_at timestamptz;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS marketing_opt_out_source text;
-- Set when a user re-subscribes a contact; older STOP messages are then ignored.
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS marketing_opt_in_at timestamptz;

-- 3 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.nurture_sequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT false,
  auto_enroll_new_leads boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX IF NOT EXISTS nurture_sequences_org_idx ON public.nurture_sequences (organization_id);

CREATE TABLE IF NOT EXISTS public.nurture_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  sequence_id uuid NOT NULL REFERENCES public.nurture_sequences(id) ON DELETE CASCADE,
  step_order integer NOT NULL,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  delay_hours integer NOT NULL DEFAULT 24 CHECK (delay_hours >= 0 AND delay_hours <= 2160),
  subject text,
  body text NOT NULL,
  whatsapp_content_sid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nurture_steps_order_uq UNIQUE (sequence_id, step_order)
);

CREATE TABLE IF NOT EXISTS public.nurture_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  sequence_id uuid NOT NULL REFERENCES public.nurture_sequences(id) ON DELETE CASCADE,
  contact_role_id uuid NOT NULL REFERENCES public.contact_roles(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'stopped')),
  stop_reason text,
  next_step_order integer NOT NULL DEFAULT 1,
  next_run_at timestamptz,
  unsubscribe_token text NOT NULL UNIQUE,
  enrolled_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  stopped_at timestamptz,
  completed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS nurture_enrollments_one_active_uq
  ON public.nurture_enrollments (sequence_id, contact_role_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS nurture_enrollments_due_idx
  ON public.nurture_enrollments (organization_id, next_run_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS nurture_enrollments_role_idx ON public.nurture_enrollments (contact_role_id);

CREATE TABLE IF NOT EXISTS public.nurture_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES public.nurture_enrollments(id) ON DELETE CASCADE,
  step_id uuid REFERENCES public.nurture_steps(id) ON DELETE SET NULL,
  step_order integer NOT NULL,
  channel text NOT NULL,
  status text NOT NULL DEFAULT 'sending'
    CHECK (status IN ('sending', 'sent', 'dry_run', 'skipped', 'failed')),
  reason text,
  recipient text,
  body text,
  external_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nurture_sends_step_uq UNIQUE (enrollment_id, step_order)
);
CREATE INDEX IF NOT EXISTS nurture_sends_org_idx ON public.nurture_sends (organization_id, created_at DESC);

-- 4 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lead_sla_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  target_minutes integer NOT NULL DEFAULT 30 CHECK (target_minutes BETWEEN 5 AND 2880),
  working_hours_only boolean NOT NULL DEFAULT true,
  work_start_minute integer NOT NULL DEFAULT 540 CHECK (work_start_minute BETWEEN 0 AND 1439),
  work_end_minute integer NOT NULL DEFAULT 1080 CHECK (work_end_minute BETWEEN 1 AND 1440),
  alerts_enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lead_sla_alerts (
  contact_role_id uuid PRIMARY KEY REFERENCES public.contact_roles(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  alerted_at timestamptz NOT NULL DEFAULT now()
);
