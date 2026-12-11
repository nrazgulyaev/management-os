-- Stage 4 (product separation) — hand a finished villa from a Development OS
-- company to a Management OS company.
--
-- The developer creates a handover (villa snapshot + owners and their shares)
-- addressed to the receiving company by its organisation code. Nothing is
-- written into the receiving company until ITS admin accepts; on accept the
-- villa, owners and ownership shares are created in the receiving org and the
-- ids are recorded here. The construction history (BOQ, sales, residual
-- inventory, investors) stays with the developer — nothing is moved.

CREATE TABLE IF NOT EXISTS public.villa_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  source_villa_id uuid NOT NULL REFERENCES public.villas(id) ON DELETE RESTRICT,
  target_organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  -- { villa: {...snapshot}, owners: [{ displayName, type, email, sharePercent }] }
  payload jsonb NOT NULL,
  note text,
  created_by_app_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  decided_by_app_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  target_project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  target_villa_id uuid REFERENCES public.villas(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT villa_handovers_not_self CHECK (source_organization_id <> target_organization_id)
);

-- At most one open handover per source villa.
CREATE UNIQUE INDEX IF NOT EXISTS villa_handovers_one_pending_per_villa
  ON public.villa_handovers (source_villa_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS villa_handovers_source_org_idx
  ON public.villa_handovers (source_organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS villa_handovers_target_org_idx
  ON public.villa_handovers (target_organization_id, status, created_at DESC);
