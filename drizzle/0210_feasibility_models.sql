-- Dev OS wave 4: project feasibility models.
--
-- One row per model (a project can have several: e.g. "4 villas" vs
-- "6 villas"; project_id NULL = a land opportunity not yet a project).
-- inputs / scenarios are JSON validated by the app (zod) and computed by the
-- pure engine (src/lib/development/feasibility/feasibility-pure.ts).
--
-- is_baseline: the project's official model (one per project).
-- shared_snapshot: frozen Base / Downside / Upside results published to the
-- investor portal for that project's investors; NULL = not shared. Investors
-- never see live drafts — only the snapshot taken when the team publishes.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.feasibility_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  notes text,
  inputs jsonb NOT NULL,
  scenarios jsonb NOT NULL,
  prefill_sources jsonb,
  is_baseline boolean NOT NULL DEFAULT false,
  shared_snapshot jsonb,
  shared_at timestamptz,
  shared_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS feasibility_models_org_idx
  ON public.feasibility_models (organization_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS feasibility_models_project_idx
  ON public.feasibility_models (project_id);
CREATE UNIQUE INDEX IF NOT EXISTS feasibility_models_one_baseline_uq
  ON public.feasibility_models (project_id)
  WHERE is_baseline AND archived_at IS NULL AND project_id IS NOT NULL;
