-- 0246 (1) Owner statements can be marked paid and voided: 0104 left both out of the CHECK, so
--          the "Mark paid" and "Void" buttons were always refused by the database.
--          A disputed statement can be reissued: the one-per-owner-villa-month index now ignores
--          the superseded original, which used to block the corrected copy.
--      (2) Management fee rules belong to a company. A general rule (no villa, no project) had
--          no owner and was applied to the statements of every company.
--      (3) Rows written before their table had organization_id get the company of their parent.
--          Only rows with a certain parent are stamped; the rest stay NULL and visible to nobody.
-- Idempotent; no row is deleted.

ALTER TABLE owner_statements DROP CONSTRAINT IF EXISTS owner_statements_status_check;
ALTER TABLE owner_statements ADD CONSTRAINT owner_statements_status_check
  CHECK (status IN ('draft','pending_approval','issued','approved','sent','disputed','cancelled','paid','voided'));

DROP INDEX IF EXISTS owner_statements_org_owner_villa_period_uniq;
CREATE UNIQUE INDEX owner_statements_org_owner_villa_period_uniq
  ON owner_statements (organization_id, owner_id, villa_id, period_month)
  WHERE organization_id IS NOT NULL AND villa_id IS NOT NULL AND period_month IS NOT NULL
    AND owner_state <> 'superseded';

ALTER TABLE management_fee_rules
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS management_fee_rules_org_idx ON management_fee_rules (organization_id);

UPDATE management_fee_rules r SET organization_id = p.organization_id
  FROM villas v JOIN projects p ON p.id = v.project_id
 WHERE r.organization_id IS NULL AND r.villa_id = v.id;
UPDATE management_fee_rules r SET organization_id = p.organization_id
  FROM projects p
 WHERE r.organization_id IS NULL AND r.villa_id IS NULL AND r.project_id = p.id;
-- General rules predate multi-company use: they are the first company's.
UPDATE management_fee_rules r SET organization_id = o.id
  FROM organizations o
 WHERE r.organization_id IS NULL AND r.villa_id IS NULL AND r.project_id IS NULL
   AND o.organization_code = 'ARCONIQUE_DEFAULT';

UPDATE notification_queue q SET organization_id = u.organization_id
  FROM app_users u
 WHERE q.organization_id IS NULL AND q.recipient_type <> 'role' AND q.recipient_id::text = u.id::text;
UPDATE notification_deliveries d SET organization_id = q.organization_id
  FROM notification_queue q
 WHERE d.organization_id IS NULL AND d.notification_id = q.id AND q.organization_id IS NOT NULL;
UPDATE in_app_notifications n SET organization_id = u.organization_id
  FROM app_users u
 WHERE n.organization_id IS NULL AND n.app_user_id = u.id;

UPDATE sla_breaches b SET organization_id = p.organization_id
  FROM maintenance_tickets t LEFT JOIN villas v ON v.id = t.villa_id
  JOIN projects p ON p.id = COALESCE(v.project_id, t.project_id)
 WHERE b.organization_id IS NULL AND b.ticket_id = t.id;
UPDATE villa_rate_overrides r SET organization_id = p.organization_id
  FROM villas v JOIN projects p ON p.id = v.project_id
 WHERE r.organization_id IS NULL AND r.villa_id = v.id;
UPDATE owner_statements s SET organization_id = p.organization_id
  FROM villas v JOIN projects p ON p.id = v.project_id
 WHERE s.organization_id IS NULL AND s.villa_id = v.id
   AND NOT EXISTS (SELECT 1 FROM owner_statements x
                    WHERE x.organization_id = p.organization_id AND x.owner_id = s.owner_id
                      AND x.villa_id = s.villa_id AND x.period_month = s.period_month);

UPDATE contacts c SET organization_id = u.organization_id
  FROM app_users u
 WHERE c.organization_id IS NULL AND u.id = COALESCE(c.linked_app_user_id, c.created_by);
UPDATE agents a SET organization_id = c.organization_id
  FROM contacts c
 WHERE a.organization_id IS NULL AND a.contact_id = c.id AND c.organization_id IS NOT NULL;
UPDATE lead_sources l SET organization_id = a.organization_id
  FROM agents a
 WHERE l.organization_id IS NULL AND l.agent_id = a.id AND a.organization_id IS NOT NULL;
UPDATE ai_assistant_runs r SET organization_id = u.organization_id
  FROM app_users u
 WHERE r.organization_id IS NULL AND r.created_by = u.id;
UPDATE direct_booking_request_events e SET organization_id = r.organization_id
  FROM direct_booking_requests r
 WHERE e.organization_id IS NULL AND e.request_id = r.id AND r.organization_id IS NOT NULL;
UPDATE guest_stay_security_events e SET organization_id = t.organization_id
  FROM guest_stay_tokens t
 WHERE e.organization_id IS NULL AND e.guest_stay_token_id = t.id AND t.organization_id IS NOT NULL;
