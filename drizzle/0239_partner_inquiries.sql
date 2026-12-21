-- 0239 Partner reservations API (wave 10): idempotent inquiry records created through
-- /api/partner/v1/inquiries. Each row points at the direct-booking hold (expiring calendar
-- hold, no payment) and the direct-booking request (operator inbox) it created. The
-- (api_key_id, idempotency_key) unique index is the replay guard. No money, no payment.

CREATE TABLE IF NOT EXISTS partner_inquiries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  api_key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  request_fingerprint text NOT NULL,
  villa_id uuid REFERENCES villas(id) ON DELETE SET NULL,
  hold_id uuid REFERENCES direct_booking_holds(id) ON DELETE SET NULL,
  request_id uuid REFERENCES direct_booking_requests(id) ON DELETE SET NULL,
  partner_reference text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_inquiries_key_idem_uidx
  ON partner_inquiries (api_key_id, idempotency_key);
CREATE INDEX IF NOT EXISTS partner_inquiries_org_idx
  ON partner_inquiries (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS partner_inquiries_hold_idx ON partner_inquiries (hold_id);
