-- =============================================================================
-- 0194 — Link bank transactions to the bill they pay (Stage 10.7 Phase 4 #4)
--
-- Vendor-bill payments (PR #341) write a dev_transactions row but recorded
-- the bill only as free text (description "Bill <no>", external_reference =
-- invoice number). The general-ledger poster needs the hard link to clear
-- Accounts Payable (Dr 2000 / Cr 1000) instead of expensing the payment a
-- second time.
--
-- Additive, nullable; backfills the link for payments already made through
-- "Pay bill" (same org, payable bill, matching invoice number). Re-runnable.
-- =============================================================================

ALTER TABLE dev_transactions
  ADD COLUMN IF NOT EXISTS related_invoice_id uuid
    REFERENCES dev_invoices(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS dev_transactions_related_invoice_idx
  ON dev_transactions (related_invoice_id)
  WHERE related_invoice_id IS NOT NULL;

UPDATE dev_transactions t
   SET related_invoice_id = i.id
  FROM dev_invoices i
 WHERE t.related_invoice_id IS NULL
   AND i.organization_id = t.organization_id
   AND i.invoice_type IN ('payable', 'receivable')
   AND t.external_reference = i.invoice_number
   AND (t.description LIKE 'Bill %' OR t.description LIKE 'Invoice %')
   AND NOT EXISTS (
     SELECT 1 FROM dev_invoices i2
      WHERE i2.organization_id = t.organization_id
        AND i2.invoice_number = i.invoice_number
        AND i2.id <> i.id
   );
