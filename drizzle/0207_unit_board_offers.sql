-- Dev OS sales wave 3a: unit availability board (release + holds) and
-- shareable offer links that show a locked price + instalment schedules.
--
-- unit_sales_controls: one optional row per unit. No row = released for sale,
-- no hold (the previous behaviour, so existing units stay sellable).
-- sales_offers: a tokenised read-only link for one unit; price is locked at
-- creation; scheme_ids are the payment plans the buyer can switch between.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.unit_sales_controls (
  villa_id uuid PRIMARY KEY REFERENCES public.villas(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  release_status text NOT NULL DEFAULT 'released'
    CHECK (release_status IN ('released', 'not_released')),
  hold_until timestamptz,
  hold_note text,
  held_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unit_sales_controls_org_idx ON public.unit_sales_controls (organization_id);

CREATE TABLE IF NOT EXISTS public.sales_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  villa_id uuid NOT NULL REFERENCES public.villas(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  price_usd_minor bigint NOT NULL CHECK (price_usd_minor > 0),
  scheme_ids uuid[] NOT NULL DEFAULT '{}',
  buyer_name text,
  note text,
  valid_until timestamptz NOT NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  view_count integer NOT NULL DEFAULT 0,
  first_viewed_at timestamptz,
  last_viewed_at timestamptz
);
CREATE INDEX IF NOT EXISTS sales_offers_org_idx ON public.sales_offers (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_offers_villa_idx ON public.sales_offers (villa_id);
