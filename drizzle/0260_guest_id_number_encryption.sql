-- 0260: guest document numbers read from desk ID scans are stored encrypted.
--   document_number_encrypted  the number, sealed by the app (AES-256-GCM)
--   document_number_last4      what the desk is shown
-- document_number stays for the rows written before this; the nightly
-- identity-docs-retention job seals them with the app's own key and empties it.
-- Additive. Apply before deploying the code that writes these columns.
SET LOCAL lock_timeout = '5s';

ALTER TABLE guest_id_documents
  ADD COLUMN IF NOT EXISTS document_number_encrypted text,
  ADD COLUMN IF NOT EXISTS document_number_last4 text;
