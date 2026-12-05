-- =============================================================================
-- 0189 · PROD-9 — unwrap double-encoded jsonb values.
--
-- The 2026-06-17 demo seed (scripts/seed-dev-os.mjs) wrote JSON objects and
-- arrays into jsonb columns as JSON *strings*: jsonb_typeof = 'string' and the
-- string's text is itself JSON ("{\"current\":800000000,…}"). Readers that
-- expect an array/object crash — /development-os/reports/cashflow-waterfall
-- threw on `projections.reduce` — or silently read nothing.
--
-- Read-only scan on prod (2026-12-05): 324 such values in 21 columns
-- (cashflow_forecasts.monthly_projections, executive_metrics_snapshots
-- receivables_aging + fx_snapshot ×89, risk_radar_alerts ×2 columns,
-- agent_outputs.detailed_output, team_capacity_tracking.allocations, …).
-- Every one parses as JSON (0 invalid). All were written in the same seed
-- minute; the app's Drizzle writers store real objects.
--
-- For every jsonb column in `public`, replace a string value whose text is a
-- JSON object or array with the parsed value. Plain JSON strings ("abc") and
-- anything that is not valid JSON are left untouched.
--
-- Idempotent: re-running updates 0 rows.
-- =============================================================================

DO $$
DECLARE
  c record;
  n bigint;
BEGIN
  FOR c IN
    SELECT table_name, column_name
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND data_type = 'jsonb'
       AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')
  LOOP
    EXECUTE format(
      'UPDATE public.%I
          SET %I = (%I #>> ''{}'')::jsonb
        WHERE jsonb_typeof(%I) = ''string''
          AND left(%I #>> ''{}'', 1) IN (''['', ''{'')
          AND (%I #>> ''{}'') IS JSON',
      c.table_name, c.column_name, c.column_name,
      c.column_name, c.column_name, c.column_name
    );
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN
      RAISE NOTICE '0189: %.% — % value(s) unwrapped', c.table_name, c.column_name, n;
    END IF;
  END LOOP;
END $$;
