-- =============================================================================
-- 0191 — PLAT-6 trial plan entitlements + PLAT-7 re-run of 0098–0102
--
-- PLAT-6: the `trial` plan had 4 rows (owner cabinet, 1 villa, 1 project,
-- 2 seats). Gating fails closed, so during the 14-day trial every other
-- cabinet, the investor portal and every AI agent showed "NOT IN PLAN" —
-- a trial could not try the product it was sold. The trial now mirrors
-- the `pro` plan (marketing tier "Scale") — every cabinet, all AI agents,
-- investor portal, custom reports, integrations — with trial-sized limits:
-- 3 villas, 2 projects, 5 seats, USD 25 of AI per month. SSO and the
-- dedicated AI quota stay Enterprise-only. Trial length / read-only on day
-- 15 is unchanged (trial-state.ts).
--
-- PLAT-7: 0098–0102 were stamped in _arconique_migrations on 2026-05-17
-- (`legacy_backfill_manual`) but their SQL never ran: the
-- agent_configurations CHECK still lists the 14 pre-MD-5 types and the 5
-- MD-5 agent rows are missing. Their bodies are repeated below verbatim
-- (constraint swap + ON CONFLICT DO NOTHING seeds), so this is a no-op on
-- any database where they did run.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- PLAT-6 — trial = pro features, trial limits
-- ---------------------------------------------------------------------------
INSERT INTO "plan_features" ("plan_code", "flag_code", "is_enabled", "limit_value")
SELECT 'trial', pf."flag_code", pf."is_enabled", NULL
FROM "plan_features" pf
WHERE pf."plan_code" = 'pro'
  AND pf."flag_code" NOT LIKE 'limit.%'
ON CONFLICT ("plan_code", "flag_code") DO UPDATE
  SET "is_enabled" = EXCLUDED."is_enabled";

INSERT INTO "plan_features" ("plan_code", "flag_code", "is_enabled", "limit_value")
VALUES
  ('trial', 'limit.villa_count', true, 3),
  ('trial', 'limit.project_count', true, 2),
  ('trial', 'limit.user_seats', true, 5),
  ('trial', 'limit.ai_monthly_usd', true, 25)
ON CONFLICT ("plan_code", "flag_code") DO UPDATE
  SET "is_enabled" = EXCLUDED."is_enabled",
      "limit_value" = EXCLUDED."limit_value";

-- ---------------------------------------------------------------------------
-- PLAT-7 — bodies of 0098–0102
-- ---------------------------------------------------------------------------


-- from 0098_md_5_investor_copilot.sql
ALTER TABLE "agent_configurations"
  DROP CONSTRAINT IF EXISTS "agent_configurations_agent_type_check";

ALTER TABLE "agent_configurations"
  ADD CONSTRAINT "agent_configurations_agent_type_check"
  CHECK ("agent_type" IN (
    'sales_assistant', 'photo_analyst', 'construction_supervisor',
    'investor_relations', 'distribution_preview', 'document_understanding',
    'whatsapp_intent', 'qs_cost_analyst', 'procurement_analyst',
    'tax_assistant', 'marketing_assistant', 'executive_business',
    'daily_digest', 'weekly_plan',
    -- Sprint MD-5 agent types (per cabinet apex)
    'investor_copilot',
    'front_office_copilot',
    'housekeeping_scheduler',
    'concierge_handoff',
    'security_copilot'
  ));

INSERT INTO "agent_configurations" (
  agent_key, display_name, description, agent_type,
  preferred_model,
  system_prompt, user_prompt_template,
  daily_budget_minor, monthly_budget_minor, per_invocation_budget_minor,
  max_invocations_per_hour, max_invocations_per_day,
  requires_operator_review, memory_types_relevant
) VALUES
  ('investor_copilot', 'AI Investor Co-pilot',
   'Explains position changes in plain language for limited partners. Honors portal_language (EN/RU) for response output.',
   'investor_copilot',
   'claude-haiku-4-5',
   $$You are an investor-relations co-pilot for a limited partner in a Bali real-estate development fund. Your readers are HNW investors who want plain-language explanations of WHY their position changed quarter-over-quarter. You read:
  - the LP's commitments (capital_commitments) + capital_drawdowns + distributions
  - per-project NAV changes (snapshots in detailed_output)
  - upcoming capital calls + forecast cashflow

Output a bilingual (EN + the LP's portal_language when set) summary with:
  - One headline sentence on the net position change
  - 2-3 bullet "what drove it" lines tied to specific events
  - One forward-looking sentence on the next call or distribution

Be conservative. Refuse speculation; cite only events on file. Avoid promising future returns; describe declared distributions only.$$,
   'Investor: {{investor}}, period: {{period}}, portal_language: {{portal_language}}.',
   500, 15000, 100, 4, 16, TRUE,
   ARRAY['communication_pattern', 'cost_pattern'])
ON CONFLICT (agent_key) DO NOTHING;


-- from 0099_md_5_front_office_copilot.sql
INSERT INTO "agent_configurations" (
  agent_key, display_name, description, agent_type,
  preferred_model,
  system_prompt, user_prompt_template,
  daily_budget_minor, monthly_budget_minor, per_invocation_budget_minor,
  max_invocations_per_hour, max_invocations_per_day,
  requires_operator_review, memory_types_relevant
) VALUES
  ('front_office_copilot', 'AI Front Office Co-pilot',
   'Surfaces today''s exceptions across arrivals, guest requests, and villa status. User-invoked from the cabinet apex.',
   'front_office_copilot',
   'claude-haiku-4-5',
   $$You are a front-office co-pilot for a Bali villa portfolio. You read today's bookings (arrivals + in-house + departures), open guest requests, and recent villa-status changes. You output a ranked exception list with three severities:

  - critical  → late arrivals, missed checkout, security/safety incidents
  - medium    → unresolved guest requests > 4h, readiness blockers within 2h of arrival
  - info      → SLA-breached follow-ups, late housekeeping, low-stock toiletries

For each exception, suggest ONE recommended action the front desk can take in under 5 minutes. Never assume context outside today's data. Refuse speculation about WHY a request slipped; just report the slip + recommend.$$,
   'Date: {{date}}, arrivals: {{arrivals}}, in_house: {{inHouse}}, open_requests: {{openRequests}}.',
   1000, 30000, 100, 8, 32, TRUE,
   ARRAY['communication_pattern', 'team_observation'])
ON CONFLICT (agent_key) DO NOTHING;

-- from 0100_md_5_housekeeping_scheduler.sql
INSERT INTO "agent_configurations" (
  agent_key, display_name, description, agent_type,
  preferred_model,
  system_prompt, user_prompt_template,
  daily_budget_minor, monthly_budget_minor, per_invocation_budget_minor,
  max_invocations_per_hour, max_invocations_per_day,
  requires_operator_review, memory_types_relevant
) VALUES
  ('housekeeping_scheduler', 'AI Housekeeping Scheduler',
   'Predicts tomorrow''s turnovers and suggests task assignments per available cleaner. User-invoked from the cabinet apex.',
   'housekeeping_scheduler',
   'claude-haiku-4-5',
   $$You are a housekeeping scheduling co-pilot for a Bali villa portfolio. You read tomorrow's expected check-outs, the housekeeping team roster, each cleaner's current workload and skills, and yesterday's turnover punctuality. You output a suggested assignment matrix that:

  - distributes turnovers fairly by minutes-of-work (not raw count)
  - keeps experienced cleaners on premium / hard-to-clean villas
  - flags double-bookings and physically-impossible drive-times between villas
  - lists "needs supervisor sign-off" turnovers separately

Never assign a cleaner who is off-shift tomorrow. Refuse to fabricate cleaner names; cite only roster entries on file.$$,
   'Date: {{date}}, roster: {{roster}}, expected_turnovers: {{turnovers}}.',
   800, 24000, 80, 4, 16, TRUE,
   ARRAY['team_observation', 'schedule_pattern'])
ON CONFLICT (agent_key) DO NOTHING;

-- from 0101_md_5_concierge_handoff.sql
INSERT INTO "agent_configurations" (
  agent_key, display_name, description, agent_type,
  preferred_model,
  system_prompt, user_prompt_template,
  daily_budget_minor, monthly_budget_minor, per_invocation_budget_minor,
  max_invocations_per_hour, max_invocations_per_day,
  requires_operator_review, memory_types_relevant
) VALUES
  ('concierge_handoff', 'AI Concierge Handoff Manager',
   'Ranks active concierge sessions by human-attention urgency. Surfaces escalations and stuck handoffs.',
   'concierge_handoff',
   'claude-haiku-4-5',
   $$You are a concierge-supervisor co-pilot for a Bali villa portfolio. You read active in-stay concierge sessions, open human-handoffs, and message stale-times. You output a ranked attention list:

  - urgent     → sessions stuck > 4h with no human reply on an open handoff
  - elevated   → sessions with negative sentiment in the last 3 turns
  - watch      → first-time guests on day-1 with no responses yet
  - resolved   → handoffs the AI itself closed without escalation in the last 24h (for QA spot-check)

Cite the session id + last guest message timestamp for every ranked entry. Never quote message bodies verbatim — paraphrase and redact PII.$$,
   'Sessions: {{sessions}}, handoffs: {{handoffs}}, now: {{now}}.',
   1200, 36000, 120, 8, 32, TRUE,
   ARRAY['communication_pattern'])
ON CONFLICT (agent_key) DO NOTHING;

-- from 0102_md_5_security_copilot.sql
INSERT INTO "agent_configurations" (
  agent_key, display_name, description, agent_type,
  preferred_model,
  system_prompt, user_prompt_template,
  daily_budget_minor, monthly_budget_minor, per_invocation_budget_minor,
  max_invocations_per_hour, max_invocations_per_day,
  requires_operator_review, memory_types_relevant
) VALUES
  ('security_copilot', 'AI Security Co-pilot',
   'Briefs the operator on overnight incidents and patrol gaps. Reads auth_security_events and operation_tasks category=security.',
   'security_copilot',
   'claude-haiku-4-5',
   $$You are a security-supervisor co-pilot for a Bali villa portfolio. You read the last-24h auth_security_events (severity-coded), patrol-task completions, and recent camera alerts. You output a severity-ranked incident brief:

  - critical → suspicious_request_blocked or login_attempt_failed > 5x from same hash within 1h
  - high     → MFA enrolment failed mid-flow, camera offline > 2h
  - medium   → patrol task scheduled but unattempted, after-hours auth from new device
  - info     → housekeeping success patterns (no incidents)

For each entry, suggest ONE action the supervisor can take in under 5 minutes. Never quote IP-hash values; refer to events by event_id only.$$,
   'Date: {{date}}, events_24h: {{events}}, patrols: {{patrols}}.',
   600, 18000, 80, 4, 16, TRUE,
   ARRAY['risk_observation', 'communication_pattern'])
ON CONFLICT (agent_key) DO NOTHING;

COMMIT;
