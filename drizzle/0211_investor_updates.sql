-- Dev OS wave 5: quarterly investor updates (approve-before-send) +
-- per-investor delivery/read tracking for the investor portal.
--
-- investor_updates: one row per (org, project, year, quarter).
--   facts          = JSON snapshot of REAL project data for the period (the
--                    only source of numbers in the text).
--   bodies         = {"en":{title,body},"ru":{...},"id":{...}} — editable text.
--   status         = draft -> edited -> approved -> sent. Editing an approved
--                    update drops it back to 'edited' and clears the approval.
--   sent_snapshot  = frozen copy of facts + bodies at send time. Investors only
--                    ever read this, never the editable draft.
-- investor_update_deliveries: who the sent update went to (investors with a
--   commitment in the project, same org), which language, the email outcome
--   (sent / dry_run / failed / skipped_no_email) and when the investor opened it.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.investor_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  period_year integer NOT NULL CHECK (period_year BETWEEN 2000 AND 2100),
  period_quarter integer NOT NULL CHECK (period_quarter BETWEEN 1 AND 4),
  period_start date NOT NULL,
  period_end date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','edited','approved','sent')),
  facts jsonb NOT NULL,
  facts_generated_at timestamptz NOT NULL DEFAULT now(),
  bodies jsonb NOT NULL,
  draft_mode text NOT NULL DEFAULT 'template' CHECK (draft_mode IN ('template','ai_polish')),
  ai_note text,
  approved_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  sent_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  sent_at timestamptz,
  sent_snapshot jsonb,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT investor_updates_period_uq UNIQUE (organization_id, project_id, period_year, period_quarter),
  CONSTRAINT investor_updates_sent_ck CHECK (status <> 'sent' OR (sent_snapshot IS NOT NULL AND sent_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS investor_updates_org_idx
  ON public.investor_updates (organization_id, period_year DESC, period_quarter DESC);
CREATE INDEX IF NOT EXISTS investor_updates_project_idx
  ON public.investor_updates (project_id);

CREATE TABLE IF NOT EXISTS public.investor_update_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  update_id uuid NOT NULL REFERENCES public.investor_updates(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  investor_id uuid NOT NULL REFERENCES public.investors(id) ON DELETE CASCADE,
  language text NOT NULL DEFAULT 'en',
  email_to text,
  email_status text NOT NULL DEFAULT 'skipped_no_email'
    CHECK (email_status IN ('sent','dry_run','failed','skipped_no_email')),
  email_detail text,
  notified_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CONSTRAINT investor_update_deliveries_uq UNIQUE (update_id, investor_id)
);

CREATE INDEX IF NOT EXISTS investor_update_deliveries_investor_idx
  ON public.investor_update_deliveries (investor_id, notified_at DESC);
