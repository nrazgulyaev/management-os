-- 0247 Statement periods belong to a company. They were shared, so one company closing November
-- closed it for everybody, and any company could change the status of any period.
--   (1) organization_id on statement_periods; a period used by several companies is copied for
--       each of them and their statements and finance links are repointed;
--   (2) unique per company + range;
--   (3) the "locked period" trigger compares with the periods of the row's own company.
-- Idempotent; nothing is deleted.

ALTER TABLE statement_periods
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE;

DROP INDEX IF EXISTS statement_periods_range_unique;

DO $$
DECLARE
  p statement_periods%ROWTYPE;
  org uuid;
  target uuid;
  is_first boolean;
BEGIN
  FOR p IN SELECT * FROM statement_periods WHERE organization_id IS NULL LOOP
    is_first := true;
    FOR org IN
      SELECT x.o FROM (
        SELECT organization_id AS o FROM owner_statements WHERE period_id = p.id
        UNION SELECT organization_id FROM owner_stay_finance_links WHERE statement_period_id = p.id
        UNION SELECT organization_id FROM direct_booking_finance_links WHERE statement_period_id = p.id
        UNION SELECT organization_id FROM journal_entries WHERE period_id = p.id
      ) x JOIN organizations g ON g.id = x.o ORDER BY g.created_at, g.id
    LOOP
      IF is_first THEN
        UPDATE statement_periods SET organization_id = org WHERE id = p.id;
        is_first := false;
      ELSE
        INSERT INTO statement_periods (organization_id, period_start, period_end, label, status, closed_by, closed_at, locked_at)
        VALUES (org, p.period_start, p.period_end, p.label, p.status, p.closed_by, p.closed_at, p.locked_at)
        RETURNING id INTO target;
        UPDATE owner_statements SET period_id = target WHERE period_id = p.id AND organization_id = org;
        UPDATE owner_stay_finance_links SET statement_period_id = target WHERE statement_period_id = p.id AND organization_id = org;
        UPDATE direct_booking_finance_links SET statement_period_id = target WHERE statement_period_id = p.id AND organization_id = org;
        UPDATE journal_entries SET period_id = target WHERE period_id = p.id AND organization_id = org;
      END IF;
    END LOOP;
    IF is_first THEN -- used by nobody yet: the first company's
      UPDATE statement_periods SET organization_id =
        (SELECT id FROM organizations ORDER BY (organization_code = 'ARCONIQUE_DEFAULT') DESC, created_at, id LIMIT 1)
       WHERE id = p.id;
    END IF;
  END LOOP;
END $$;

ALTER TABLE statement_periods ALTER COLUMN organization_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS statement_periods_org_range_unique
  ON statement_periods (organization_id, period_start, period_end);

CREATE OR REPLACE FUNCTION fn_prevent_locked_period_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  effective_date date;
  org uuid;
  conflict text;
BEGIN
  effective_date := (r ->> CASE TG_TABLE_NAME
    WHEN 'revenue_lines'        THEN 'service_date'
    WHEN 'fee_lines'            THEN 'fee_date'
    WHEN 'expense_lines'        THEN 'expense_date'
    WHEN 'tax_lines'            THEN 'tax_date'
    WHEN 'reserve_movements'    THEN 'movement_date'
    WHEN 'management_fee_lines' THEN 'fee_date'
    WHEN 'finance_adjustments'  THEN 'adjustment_date'
  END)::date;
  IF effective_date IS NULL AND TG_TABLE_NAME IN ('revenue_lines', 'fee_lines') THEN
    effective_date := CURRENT_DATE;
  END IF;
  IF effective_date IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  org := COALESCE(
    (SELECT pr.organization_id FROM villas v JOIN projects pr ON pr.id = v.project_id WHERE v.id = (r ->> 'villa_id')::uuid),
    (SELECT pr.organization_id FROM projects pr WHERE pr.id = (r ->> 'project_id')::uuid),
    (SELECT b.organization_id FROM bookings b WHERE b.id = (r ->> 'booking_id')::uuid),
    (SELECT o.organization_id FROM owners o WHERE o.id = (r ->> 'owner_id')::uuid)
  );

  SELECT label INTO conflict
    FROM statement_periods
   WHERE organization_id = org
     AND status IN ('closed','locked')
     AND effective_date BETWEEN period_start AND period_end
   ORDER BY status DESC
   LIMIT 1;

  IF conflict IS NOT NULL THEN
    RAISE EXCEPTION
      'Period locked: cannot % row in % whose date % falls inside closed/locked period "%". Use a finance_adjustment instead.',
      TG_OP, TG_TABLE_NAME, effective_date, conflict
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN COALESCE(NEW, OLD);
END
$$;
