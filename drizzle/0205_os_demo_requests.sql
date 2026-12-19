-- os.arconique.com "Book a demo" / contact requests.
--
-- Platform-level sales leads for Arconique OS itself (prospective customer
-- companies), not tenant data — so no organization_id. Written by the public
-- POST /api/os/demo-request route (rate-limited, validated), read only by
-- super-admins on /platform/demo-requests.
-- Idempotent.

CREATE TABLE IF NOT EXISTS public.os_demo_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL DEFAULT 'demo' CHECK (kind IN ('demo', 'contact')),
  full_name text NOT NULL,
  email text NOT NULL,
  company text,
  phone text,
  country text,
  product text CHECK (product IS NULL OR product IN ('management', 'development', 'bundle', 'not_sure')),
  portfolio_size text,
  preferred_time text,
  message text,
  source_path text,
  utm jsonb,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'scheduled', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS os_demo_requests_created_idx
  ON public.os_demo_requests (created_at DESC);
CREATE INDEX IF NOT EXISTS os_demo_requests_status_idx
  ON public.os_demo_requests (status, created_at DESC);
