-- Wave 7 — SaaS subscription dunning + billing (invoice) history.
-- Idempotent.
ALTER TABLE org_subscriptions ADD COLUMN IF NOT EXISTS past_due_since timestamptz;

-- Invoices mirrored from Stripe webhooks (invoice.*). One row per (org, stripe invoice).
CREATE TABLE IF NOT EXISTS billing_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id uuid,
  stripe_invoice_id text NOT NULL,
  number text,
  status text NOT NULL DEFAULT 'open',
  currency text NOT NULL DEFAULT 'usd',
  amount_due_minor bigint NOT NULL DEFAULT 0,
  amount_paid_minor bigint NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 0,
  hosted_invoice_url text,
  invoice_pdf_url text,
  period_start timestamptz,
  period_end timestamptz,
  invoice_created_at timestamptz,
  paid_at timestamptz,
  last_stripe_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_org_stripe_uq ON billing_invoices (organization_id, stripe_invoice_id);
CREATE INDEX IF NOT EXISTS billing_invoices_org_created_idx ON billing_invoices (organization_id, invoice_created_at DESC);

-- One row per (subscription, past-due episode, stage) — the idempotency gate for dunning reminders.
CREATE TABLE IF NOT EXISTS billing_dunning_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL,
  past_due_since timestamptz NOT NULL,
  stage_day integer NOT NULL,
  kind text NOT NULL DEFAULT 'reminder',
  recipients integer NOT NULL DEFAULT 0,
  email_status text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_dunning_reminders_uq ON billing_dunning_reminders (subscription_id, past_due_since, stage_day);
CREATE INDEX IF NOT EXISTS billing_dunning_reminders_org_idx ON billing_dunning_reminders (organization_id);
