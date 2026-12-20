-- Dev OS sales wave 3b: Deal Room — a per-sale checklist on top of a
-- contract group (reservation → agreement → instalments → notarial deed →
-- handover). Facts the system already knows (reservation paid, parts signed,
-- instalments paid, AJB completed, handover accepted) are derived live and
-- never stored here; this table only holds the hand-ticked items, their due
-- dates and notes, plus custom items a seller adds.
--
-- org_closed_days: extra non-working days per org (e.g. Bali Galungan /
-- Kuningan) on top of the built-in Indonesian national holidays + cuti
-- bersama, used for business-day countdowns.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.deal_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  contract_group_id uuid NOT NULL REFERENCES public.contract_groups(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  stage text NOT NULL
    CHECK (stage IN ('reservation', 'agreement', 'payments', 'deed', 'handover')),
  label text,
  due_date date,
  note text,
  done_at timestamptz,
  done_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CONSTRAINT deal_checklist_items_group_key_uq UNIQUE (contract_group_id, item_key)
);
CREATE INDEX IF NOT EXISTS deal_checklist_items_org_idx
  ON public.deal_checklist_items (organization_id, contract_group_id);

CREATE TABLE IF NOT EXISTS public.org_closed_days (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  closed_date date NOT NULL,
  name text NOT NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, closed_date)
);
