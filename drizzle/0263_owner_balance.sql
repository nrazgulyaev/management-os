-- 0263: the owner's balance and withdrawals.
--   1. Entries of the balance: a sent statement adds (or takes off) its net, a paid
--      payout takes off its amount, the office records top-ups and opening balances.
--   2. A payout can be asked for by the owner and declined with a reason.
-- Additive. Statements already sent and payouts already created stay off the balance;
-- what was owed before is recorded by the office as an opening balance.
-- RLS has no policy on purpose: only the server reads this table.
SET LOCAL lock_timeout = '5s';

-- 1 ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS owner_balance_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('statement', 'payout', 'top_up', 'opening', 'correction')),
  -- Signed: plus is the owner's money, minus is taken off or owed by the owner.
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  currency text NOT NULL CHECK (char_length(currency) = 3),
  statement_id uuid REFERENCES owner_statements(id) ON DELETE RESTRICT,
  payout_line_id uuid REFERENCES payout_lines(id) ON DELETE RESTRICT,
  note text CHECK (char_length(note) <= 280),
  entry_date date NOT NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'statement') = (statement_id IS NOT NULL)),
  CHECK ((kind = 'payout') = (payout_line_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS owner_balance_entries_owner_idx ON owner_balance_entries (organization_id, owner_id, currency);
CREATE INDEX IF NOT EXISTS owner_balance_entries_statement_idx ON owner_balance_entries (statement_id);
-- One payout is taken off once.
CREATE UNIQUE INDEX IF NOT EXISTS owner_balance_entries_payout_uidx ON owner_balance_entries (payout_line_id);

ALTER TABLE owner_balance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_balance_entries FORCE ROW LEVEL SECURITY;

-- 2 ---------------------------------------------------------------------------
ALTER TABLE payout_lines
  -- false = created before the balance existed: it never touches the balance.
  ADD COLUMN IF NOT EXISTS on_balance boolean NOT NULL DEFAULT false,
  -- Set when the owner asked for the money in the cabinet.
  ADD COLUMN IF NOT EXISTS requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_note text CHECK (char_length(owner_note) <= 500),
  ADD COLUMN IF NOT EXISTS decline_reason text CHECK (char_length(decline_reason) <= 500);
