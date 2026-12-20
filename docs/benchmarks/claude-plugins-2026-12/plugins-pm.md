# Property-management / ops / maintenance / guest / finance plugin cluster — benchmark vs Arconique Management OS

Date 2026-12-20. Method: `gh api` on public repos (read README/SKILL.md/.mcp.json only, nothing run), WebSearch/WebFetch for closed vendors. No logins. Note: `docs/PLATFORM-COMPARATIVE-AUDIT-2026-12.md` does not exist; the baseline used is `docs/PLATFORM-COMPARATIVE-AUDIT-2026-07.md` (+ `docs/comparative-audit/mgmt-*.md`).

KEY FINDING: almost none of these are "features" to copy. They are **Claude connectors (remote MCP servers) + SKILL.md workflow prompts** on top of a PMS. The product-level value is (a) the connector pattern itself, (b) a handful of well-designed workflows (maintenance triage from photo, owner-statement/trust checks, arrears chasing, onboarding with confirm-gates). Most are US/UK/AU long-term-rental (leases, rent roll, 1099, deposit schemes) = irrelevant to Bali short-term villas.

---
## 1. Per-product blocks

### AppFolio Realm-X (By AppFolio) — closed
- What: US residential/commercial PMS. Connector launched Jun 2026 (Apartmentalize); remote MCP `https://mcp.appfolio.com/mcp`. "Agent-to-agent": Claude passes natural-language to Realm-X, which executes multi-step work inside AppFolio.
- Tools: directory lists **a single tool `chat`** (all intelligence is server-side in Realm-X).
- Workflows (vendor examples): improve listings + write descriptions back to AppFolio; YoY occupancy analysis + per-property retention actions + memo; "which properties resolve maintenance fastest and where are bottlenecks"; draft resident/owner comms.
- Governance: Core plan = read only; Plus/Max = read+write; every action under the user's existing permissions with human approval per action.
- Ideas: (1) one-tool "ask our agent" connector is the cheapest to ship and keeps our guardrails server-side; (2) read/write tiering by plan = monetisation hook.
- Sources: https://claude.com/marketplace/connectors/appfolio-realm-x · https://www.appfolio.com/blog/appfolio-connects-realm-x-to-anthropic-claude · https://knowledge.appfolio.com/en/articles/15123460-connecting-claude-to-appfolio-realm-x

### Yardi Virtuoso (By Yardi) — closed
- What: enterprise PM/asset-management suite. Connector (announced Sep 2025, GA Jun 2026 in Virtuoso Enterprise), `https://mcp.virtuoso.ai/mcp`; second connector Yardi Matrix (market data).
- Listed tools: `rfm_connectai_create_work_order`, `rfm_connectai_search_work_orders`, `rfm_workorder_mark_work_order_as_complete`, `vn_mcpframework_get_autocomplete`, `vn_mcpframework_list_autocomplete_types` (autocomplete = entity-id resolution helper, i.e. "search before write").
- Pitch: query financial models, predictive-maintenance insight, scenario analysis; auth through Yardi so permissions follow the user.
- Ideas: entity autocomplete tools so the model resolves "Villa Kemala" -> id before writing.
- Sources: https://claude.com/marketplace/connectors/yardi-virtuoso · https://www.yardi.com/news/press-releases/yardi-adds-virtuoso-connector-for-claude-to-its-ai-platform/ (page returned 403 to fetch; summarised from search snippets)

### PropertyMe (By PropertyMe; github propertyme/ai-skills) — AU/NZ PMS
- Repo contains plugin.json, `.mcp.json` -> `https://mcp.propertyme.com/mcp/v1` (HTTP), one skill `propertyme-mcp`.
- Tools referenced in SKILL.md: `create_session` (must be first; session id sent as header), `set_portfolio`, `list_portfolios`, `get_current_user`, `list_properties`/`search_properties`/`get_property`, `list_contacts`/`search_contacts`, `list_jobs`, `list_tasks`, `list_inspections`, `list_lease_renewals`/`get_lease_renewal`, `list_team_members`. Docs also mention inspection-route optimisation.
- Skill design (good template): domain glossary ("never say GUID/lot"), "verify active portfolio first", "'my' queries -> get_current_user then filter by ManagerMemberId", "search before get", pagination rules (limit 2000), status label translation tables (`inprogress`->"in progress"), explicit job lifecycle (Reported->Quoted->Approved->Assigned->Finished->Closed), lease renewal states (todo/in progress/pending signatures/closed) with per-party milestones, rate-limit etiquette (batch 5, wait 5s), "MCP not enabled -> ask admin".
- Ideas: session/portfolio switching = our multi-property-org / multi-org user; presentation rules (never show IDs); inspection routing.
- Sources: https://github.com/propertyme/ai-skills (README, skills/propertyme-mcp/SKILL.md)

### HomeLantern — closed/unverified
- Third-party directory (unverified publisher) lists 19 tools: `whoami`, `get_action_surface`, `list_properties`, `get_property`, `list_tenants`, `get_lease_terms`, `list_documents`, `list_tasks`, `list_maintenance_jobs`, `get_maintenance_job`, `list_notifications`, `list_contractors`, `get_financial_summary` (read); `create_task`, `update_task`, `mark_notification_read`, `create_maintenance_request`, `update_maintenance_request`, `execute_maintenance_command` (write; need explicit confirmation + idempotency key). Cannot pay, change rent/financials, sign leases, invite tenants. ChatGPT-side page says read-only.
- Ideas: `get_action_surface` (a "what can I do / what needs me" entry-point tool); idempotency key on every write.
- Source: https://apitracker.io/mcp-marketplace/homelantern--mcp-dd01e314d52204a154567e51 (not vendor-confirmed)

### PAM — Property AI Manager (callum-coder/pam-plugin; Let Safe Ltd, UK landlords)
- `.mcp.json` -> `https://app.propertyaimanager.com/mcp`. 3 skills: `manage-portfolio`, `log-repairs-and-expenses`, `onboard-a-tenant`.
- READ tools: `list_properties`, `get_rent` (rent, Direct Debit, payments), `get_compliance` (certificates EICR/gas/EPC/alarms), `get_maintenance`, `get_tenant`, `get_prs_readiness`, `get_document_link` (24h signed link), `find_contractors` (read-only), `list_onboarding_cases`.
- RECORD tools (no outbound comms): `create_job` (`let_pam_handle` flag), `update_certificate`, `book_expense` (SA105 category), `start_onboarding`, `update_onboarding`, `mark_job_self_managed`, `pause_job_sourcing`, `record_onboarding_money_received`, `record_onboarding_deposit_protected`, `record_onboarding_handover_done`.
- CONFIRM-GATED (`confirmed:true` after an explicit yes): `start_job_sourcing` (AI voice agent phones contractors, discloses it is AI), `approve_job_quote`, `approve_onboarding_terms`, `approve_/decline_onboarding_applicant`, `withdraw_onboarding`.
- Explicit three-tier safety model published in README: Read / Record-only / Asks-first / Acts-immediately, plus "cannot move money, take bank details, change access"; read-only connection option at connect time; nothing hard-deleted.
- Workflows: "what needs my attention" = compliance expiring <90d + jobs waiting on owner + missed rent, lead with most urgent; onboarding state machine with 2 approval gates ("ask max two questions per message").
- Ideas: attention-digest skill; tiered write safety; AI-caller disclosure; read-only connect mode.
- Sources: https://github.com/callum-coder/pam-plugin

### Onsite (Onsite FM) — not found
- No Claude connector/plugin located by search (searched claude.com marketplace and web). Cannot analyse. Likely facilities-management work-order tool; treat as comparable to Latchel/Yardi work-order tools. Needs founder to supply the exact marketplace URL.

### Property Management Operator (revuitysystems/revuity-property-management-operator)
- Pure prompt plugin, no MCP, no code. Single skill `property-operations`.
- Workflow content: source hierarchy (policy > lease > records > legal only if supplied); intake fields (property/unit, requester, issue, verified facts, urgency per supplied policy, access constraints, owner, next action, due date, escalation condition); maintenance state machine `request -> clarify -> classify -> assign -> schedule -> access -> complete -> verify -> close`; vendor brief (scope, location, timing, access, estimate state, insurance, completion evidence); renewal tracker (notice dates, decision owner, signature status); delinquency drafts neutral; weekly "operating review" = open work orders by age, repeat issues, vendor bottlenecks, inspections, lease events, exceptions. Explicit authority boundary list (fees, spending, legal notices need human).
- Ideas: "verify" step + completion evidence before close; repeat-issue detection; vendor brief generator.
- Source: https://github.com/revuitysystems/revuity-property-management-operator

### Tenant Replies (github grayskripko/marketing-skills) — NOT a tenant product
- That repo is an SEO/copywriting marketing-skills collection (seo-audit, ai-seo, copywriting-kit, linkedin-warm-leads, search-update-check). No tenant-replies plugin exists in it (searched tree + `gh search repos`). Closest real analogue is fixRAgent's `tenant-reply` skill (below). Marked: SKIP / mis-identified. (Founder list entry probably wrong repo.)

### HappyCo — closed (property inspections / work orders)
- Connector for Claude/ChatGPT; support page says "Coming soon / pending Anthropic directory approval". Today: aggregate Q&A on work-order data by technician/property/period ("which tech has highest avg HVAC completion time"), custom dashboards from live permission-scoped data. Roadmap 2026: ask about individual work orders; bulk create/update work orders from Claude (admin). Inspections not mentioned.
- Ideas: technician performance / completion-time analytics; bulk work-order create from chat.
- Sources: https://support.happy.co/hc/en-us/articles/50930455726228 · https://happy.co/media/connect-happyco-data-to-the-ai-tools-your-team-already-uses

### Latchel MCP — closed (resident-maintenance coordination)
- `https://app.latchel.com/mcp/user-tools`, in Claude directory; OAuth, per-user login, company-scoped.
- 14 tools: READ `get_work_orders`, `get_work_order_details`, `get_work_order_logs` (activity history), `get_tasks`, `get_task_details`, `get_properties`, `get_residents`, `get_company_users`, `get_company_user_groups`, `who_am_i`; WRITE `create_work_order`, `create_task`, `resolve_task`, `defer_task`.
- Model: work order -> tasks; chat closes/defers tasks ("Close out tasks my team finished yesterday", "Push this follow-up to Monday"). Assistant confirms before writes; MCP-created records are ordinary + audited.
- Ideas: work-order/task two-level model with `defer`; `who_am_i`; write-confirmation FAQ.
- Source: https://latchel.com/claude-mcp-connector/

### fixRAgent (russ4102/fixragent-claude-plugin; AR Logic LLC)
- MCP `https://fixragent.com/mcp` (key optional via `x-triage-key`). Tools: `try_sample`, `assess_property_photo` (base64 photo + optional reporter text), `get_triage_profile`.
- Output "Triage Profile": asset type, tier **EMERGENCY / TODAY / THIS WEEK / WHENEVER**, trade required, safety_hazard + detail, fault_detected/summary, resident_explanation, N-of-N model agreement, shareable URL. EXIF GPS stripped server-side.
- Skills: `triage-maintenance-photo` (danger-first rule, never fabricate urgency, honest "fault not visible != OK"), `tenant-reply` (<=320 char message from the profile only, no cost/blame, `[visit time]` placeholder, safety line first), `work-order-note` (plain-text paste-able layout PRIORITY/ASSET/TRADE/FAULT SEEN/SAFETY/REPORTED AS/TELL RESIDENT).
- Ideas: photo->urgency/trade triage with 3-read agreement; 4-tier urgency vocabulary; reply drafted strictly from structured fields.
- Source: https://github.com/russ4102/fixragent-claude-plugin

### Casapay Connect (casapay/casapay-connect; EU rent FinOps)
- MCP `https://connect.casapay.com/mcp/casapay`. 4 skills.
- Tools: `create_payment_link` (needs `confirm=true` + `idempotency_key`; reuses tenant/agreement/invoice), `create_checkout_session`, `list_payment_requests` (`without_invoice` to find failed intake), `list_invoices` (filters status/overdue/tenant/type/dates), `get_invoice` (with `money_flow` = tenant leg vs payout leg), `get_overdue_report` (ageing buckets 1-7/8-30/31-60/60+ per currency), `get_payout_report` (settled vs stuck holds, flags missing payout IBAN + diagnosis), `get_revenue_summary`, `list_payment_agreements`, `transition_payment_agreement` (state machine, illegal transitions rejected), `list_organisations`.
- Workflows: collection status + drafted reminders (firmer as delay grows, never threatening, connector cannot send); reconciliation "two legs" (collected vs paid-out) + bank-statement match amount/date +-3 days + xlsx export; preview-table-then-confirm for batch links; "check duplicates before creating".
- Ideas: two-leg money_flow on every payment; ageing report; stuck-payout diagnosis; idempotency+confirm contract.
- Source: https://github.com/casapay/casapay-connect

### Chameleon Control / UpHome Control (Chameleon Smart Home) — not found
- No Claude connector or public API docs located. UpHome = smart-home/access-control/energy platform with a Controller app. Closest relevant: our smart-lock gap (audit: IOT-001 intent-only). Treat as an IoT-integration lead only; ask the vendor for an API. Competing Claude-connected IoT: Homey MCP, Nanoleaf (search result), not checked deeper.
- Sources: https://apps.apple.com/us/app/-/id1609437077 (app), search results only.

### Flipper Bookkeeping + Multifamily Bookkeeping (ykrei/*; US bookkeeping firm marketing plugins)
- Public no-auth MCPs (flipperbookkeeping.com/mcp, multifamilybookkeeping.com/mcp): read their guides + calculators only (NOI/loan coverage, price quote, chart of accounts). Real value = the skills, which are file-based check procedures run on the user's own docs.
- Multifamily skills: `check-owner-statement` (12-line check of a manager's owner statement vs rent roll, bank, management contract; 6-part statement anatomy: beginning cash, rent by unit vs due, expenses with invoice, mgmt fees with rate/base, owner payment, ending cash), `three-way-reconciliation` (adjusted bank = book trust balance = sum of owner+tenant ledgers; manager's own money commingled check), `find-negative-owner-ledger` (sort ledgers, below-zero = shortage, below-reserve = watch list; causes: bill > balance, payout before rent cleared, bounced payment), `rent-roll-vs-bank` (name every dollar of gap: vacancy, prepaid, deposit banked as rent, fee netted, timing, returned payment), `apartment-month-end-close` (15 steps), `hoa-treasurer-monthly-check`.
- Flipper skills: `flip-profit-check`, `flip-holding-costs`, `books-vs-bank` (debugging recipe: opening balance first, timing items, exact-amount twin, half-amount sign flip, divisible-by-9 transposition; never post a plug), `contractor-w9-1099-records`, `real-estate-month-end-close` (8 steps), `wholesale-deal-profit`.
- Ideas: "ledger below zero / below reserve" early-warning, the statement self-audit checklist, "never plug" reconciliation discipline, "open items" list.
- Sources: https://github.com/ykrei/multifamily-bookkeeping-plugin · https://github.com/ykrei/flipper-bookkeeping-plugin

### MyOps — real-estate agent back-office (unverified directory listing)
- `https://mcp.myops.ai/mcp`; 20 tools, role-gated: `query_active_listings`, `query_pending_sales`, `query_closed_sales`, `query_agent_performance`, `query_team_income`, `query_expenses_summary`, `query_contract_by_address`, `find_documents`/`read_document`/`find_in_document`, `query_tasks`, `create_task`, `create_checklist`, `add_task_to_checklist`, `confirm_action`/`reject_action` (explicit pending-action protocol), `get_current_date`. Brokerage back office, not PM.
- Ideas: `confirm_action`/`reject_action` as a first-class two-step write protocol; in-document search tools.
- Source: https://apitracker.io/mcp-marketplace/myops--mcp-b91216fa9ea0339dc8bc83d0

### Intelas — not found
- No results at all in connectors directories / web. Cannot analyse; need exact URL from founder.

### Rocalyn Edge (rocalyn/rocalynedge-plugin) — AI call-answering for real-estate agents (sales)
- MCP `https://mcp.rocalynedge.com/mcp`, read-only. Tools used by skills: `get_account_summary`, `get_setup_status`, `get_schedule`, `list_listings`, `get_listing`, `get_call_analytics`, `list_calls` (window_days), `get_call`, `list_texts`, `list_contacts`, `search_help`, `get_help_article`.
- Skills: `get-started` (shows what the account did for you in real numbers, offers <=3 next setup steps based on config state), `film-a-walkthrough` (video -> reviewed facts -> "Add to knowledge" -> preview before live), `connect-calendar`, `build-the-relationship` (caller story brief; every promise the AI made = a follow-up; CRM-agnostic: ready-to-paste record), `weekly-call-recap` (callbacks ordered: unbooked showing requests > messages left > questions passed to agent > rest), `seller-update` (counts/topics only, never caller identity, <150 words).
- Ideas: owner-update drafted from listing activity (maps to owner portal "your villa this month"); "promises the AI made" tracking; ordered callback queue; knowledge-from-video ingestion for the concierge; setup-coach.
- Source: https://github.com/rocalyn/rocalynedge-plugin

### REMO (remollc/remo-claude-plugin) — ops platform for real-estate media studios
- MCP `https://mcp.remo-app.com/mcp`. 5 skills (booking, money, daily-run, jobs, studio-setup) which hold NO rules: each calls `get_playbook(topic)` and `get_handbook` on the server so rules are always current and match connection permissions; "studio policy wins where more specific". Connector can read jobs/schedule/team/clients/catalog and **propose changes a manager approves in REMO** (approval inbox).
- Ideas: server-served playbooks (skill = thin pointer; policy lives in product, per-org, versioned); propose->approve inbox for AI writes.
- Source: https://github.com/remollc/remo-claude-plugin

---
## 2. Capability mapping

Status legend: HAVE / PARTIAL / MISSING. Evidence = path in repo.

| Capability | Who has it | Our status | Verdict |
|---|---|---|---|
| Connector/MCP server for external AI clients | AppFolio, Yardi, PropertyMe, Latchel, HomeLantern, PAM, Casapay, REMO, Rocalyn | MISSING. No MCP code anywhere (`grep mcp src` = 0). We have `/api/v1/{holds,leads,quote,investors,projects,transactions}` (public booking-hold/quote + dev-OS keys via `src/lib/development/server/api/api-key-actions.ts`) and an in-app tool allowlist `src/features/ai/operations-copilot/tools-allowlist.ts` (8 read tools) | ADOPT (see §5) |
| AI maintenance triage from photo -> urgency+trade+resident line | fixRAgent | PARTIAL: `maintenance-triage` agent code in `ai-agents/registry.ts`; maintenance tickets `operations/schema.ts`, SLA `features/maintenance/sla.ts`; no photo-vision triage, no 4-tier urgency tied to SLA | ADOPT |
| Work order -> task two-level, defer/resolve, activity log | Latchel, Yardi, HomeLantern | HAVE (tasks/tickets/checklists/preventive: `features/operations`, `maintenance-intelligence`, audit log `features/audit`) | ALREADY-BETTER (we add preventive plans, risk events, owner-chargeable damage) |
| Vendor brief + quote parsing + vendor matching | Revuity, PAM (AI phones contractors) | HAVE: `ai-agents/vendors/{quote-parser,vendor-matcher,vendor-score-*}.ts` | ALREADY-BETTER; PAM's "AI voice calls contractors" = SKIP (Bali = WhatsApp, not voice) |
| Tenant/guest reply drafted strictly from structured data | fixRAgent, Revuity | HAVE: `ai-agents/concierge/concierge-agent.ts` (RAG, citations, safety, human handoff), `inbox-draft-actions.ts` | ALREADY-BETTER |
| Compliance-certificate expiry tracking (gas/EICR/EPC) | PAM | PARTIAL/irrelevant: `documents/category-meta.ts`, `visa-watcher.ts`; Bali analogue = villa permits (PBG/SLF, pondok wisata/TDUP, pajak PB1, lease expiry, insurance, pool/septic servicing) | IMPROVE (re-skin as "villa compliance & expiry calendar") |
| "What needs my attention" cross-domain digest | PAM, REMO daily-run, Rocalyn recap | PARTIAL: `ai-agents` daily-digest (`app/api/agents/daily-digest`), `getOperationsMetrics` | IMPROVE (rank by urgency, include money + compliance) |
| Rent/arrears ageing + chase reminders | Casapay, PAM, Hemlane | N/A for villa STR (guests prepay); relevant analogue = owner charge recovery, unpaid service orders, direct-booking balance due: `features/direct-booking` deposit/balance FSM | PARTIAL; small IMPROVE: ageing report on unpaid balances |
| Two-leg money flow (collected vs paid out), stuck-payout diagnosis | Casapay | PARTIAL: payouts + statements exist (`features/owner-statements`, `payments`), manual mark-paid; no "stuck + why" view | IMPROVE |
| Idempotency key + preview + explicit confirm on every AI/API write | Casapay, HomeLantern, PAM, MyOps | PARTIAL: confirm UX exists in UI; `/api/v1/*` no idempotency convention; audit insists on org-scoping | ADOPT (design rule for MCP) |
| Owner-statement self-audit (12-line check, ledger-below-zero, reserve watch) | Multifamily bookkeeping | HAVE core: `statement-net-pure.ts` Σ(lines)==net invariant, `ai-agents/statements/statement-anomaly.ts`, `statement-transparency/*` (reconciliation-pure, warnings) | ALREADY-BETTER; IMPROVE: add owner-ledger "below reserve / negative" early warning + "gap explainer" for payout != expected |
| Trust-account three-way reconciliation | Multifamily bookkeeping, AppFolio/Buildium | MISSING (flagged in 07 audit). US-legal requirement; Indonesia has no equivalent trust rule | SKIP as legal feature; keep cheap "owner funds held" ledger check only |
| Bank reconciliation "never plug; find the twin / sign flip / x9 transposition" | Flipper | PARTIAL: banking auto-recon exists (see memory #280); diagnostic hints not present | IMPROVE (S) |
| Month-end close checklist with open-items list | Flipper, Multifamily | PARTIAL: `finance` period-lock exists; no close checklist wizard | IMPROVE (M) |
| 1099 / W-9 | Flipper | N/A | SKIP |
| Lease renewal / notice workflow | PropertyMe, Revuity, Realm-X | Analogue = owner contract/villa lease renewals and owner-management-agreement expiry; MISSING as tracker | IMPROVE (S): renewal-radar for owner mgmt agreements + villa land leases (Bali leaseholds are long) |
| Applicant screening / tenant onboarding gated workflow | PAM, Hemlane | Analogue = owner onboarding: `ai-agents/owners/onboarding-doc-checker.ts` + guided setup | ALREADY-BETTER |
| Inspections (routine/entry/exit) + route optimisation | PropertyMe, HappyCo | PARTIAL: generic checklists only (07 audit: no first-class Inspection flow) | IMPROVE (M): villa inspection (arrival-ready, mid-stay, post-checkout) with photo evidence |
| Maintenance analytics: tech completion time, repeat issues, bottlenecks | HappyCo, Revuity, Realm-X | PARTIAL: `maintenance-intelligence/risk.ts`, SLA; no "repeat issue" / per-vendor/per-staff cycle-time board | ADOPT (S/M) |
| Listing copy improvement agent writing back | Realm-X | PARTIAL: `marketing-assistant` agent; channel listing matcher | IMPROVE (S) |
| Owner update drafted from activity ("seller update") | Rocalyn | HAVE: owner portal insights `owner-portal/get-owner-insights.ts`, `owner-intelligence`; no one-click "monthly owner letter" | IMPROVE (S) |
| Promise-tracking from AI conversations ("AI told guest we'd follow up") | Rocalyn | MISSING: concierge handoff exists, but no extracted commitments list | ADOPT (S/M) |
| Knowledge ingest from walkthrough video | Rocalyn | MISSING: `villa-guides` + `villa-handover` are manual; AI concierge grounded on typed content | ADOPT (M) |
| Server-served playbooks (policy lives in product, skills are pointers) | REMO | PARTIAL: org policy tables exist (turnover policy, statement settings, comp-policy-checker) | ADOPT (pattern) |
| Propose->approve inbox for AI writes | REMO, Realm-X (approval per action) | PARTIAL: agent run outputs `api/ai/output/[runId]`, `inbox-draft-actions.ts` | IMPROVE: single "Agent proposals" queue |
| Smart-lock / IoT control | Chameleon (assumed) | PARTIAL/stub IOT-001 | Needs API from vendor; ADOPT as integration lead only |
| Voice AI calling contractors | PAM | MISSING | SKIP (Bali ops run on WhatsApp; we have `messaging`) |
| Messaging inbound/outbound | Hemlane, PAM | HAVE: `lib/messaging/*`, WhatsApp, per-org routing | ALREADY-BETTER |
| AI call-answering for sales leads | Rocalyn | N/A for mgmt; marginal for Dev OS | SKIP |
| Dashboards from chat | HappyCo | N/A | SKIP |

---
## 3. Top 10 ideas to adopt (ranked)

1. **Arconique MCP connector, read-first (see §5)**. Screen: Settings > Integrations > "AI assistants" (generate connector URL/token, scopes, read-only toggle, audit log). Data: org-scoped reads via existing services. Effort L (M for read-only v1). Extends `src/features/ai/operations-copilot/tools-allowlist.ts`, `api-key-actions.ts` (key issuance), `tenancy:guard`.
2. **Photo-first maintenance triage**: guest/staff/WhatsApp photo -> `{asset, tier EMERGENCY|TODAY|THIS WEEK|WHENEVER, trade, safety_hazard, resident_explanation}` attached to a ticket, SLA clock from tier, "photo shows no fault != OK" wording, 3-read agreement score. Data: photo upload (`api/operations/task-photos`), vision model call, `operations` tickets + `maintenance/sla.ts`. Effort M. Extends `maintenance-triage` agent stub in `ai-agents/registry.ts` and `ai-agents/vendors/vendor-matcher.ts` (auto-suggest vendor from trade). Also fix the offline-photo P0 first (07 audit).
3. **"Needs attention" ranked inbox** (PAM + REMO daily-run + Rocalyn callback order): single list = unbooked arrivals missing prep, SLA breaches, expiring permits/leases, payouts stuck, disputed statements, guest messages awaiting reply >N min; each row has a one-click action. Data: existing queries only. Effort M. Extends `app/api/agents/daily-digest` and `getOperationsMetrics`.
4. **Write-safety contract for all AI/MCP writes** (Casapay/HomeLantern/PAM/MyOps): `preview -> confirm=true + idempotency_key`, tiers READ / RECORD / ASK-FIRST / FORBIDDEN (money movement, payouts, role/ACL), read-only connect mode, every write logged in `features/audit` with `actor=ai:<client>`. Effort S-M; prerequisite for #1 writes.
5. **Commitments extracted from AI/guest conversations** (Rocalyn "promises to keep"): when concierge answers "we'll send housekeeping at 3pm", store a commitment with due time, owner, status; surface in #3 and on the booking. Data: new small table + hook in `concierge-agent.ts` / `inbox-draft-actions.ts`. Effort S-M.
6. **Owner-ledger early warning + payout "why stuck" explainer** (Multifamily + Casapay): per owner, flag balance < reserve or negative, payout != expected, held by dispute, missing bank details, currency mismatch; plain-language diagnosis. Data: `owner-statements`, payouts. Effort M. Extends `statement-anomaly.ts`, `statement-transparency/warnings.ts`.
7. **Maintenance performance board** (HappyCo/Revuity): cycle time by staff/vendor/category, repeat issues per villa/asset within 30/90d, aging buckets of open tickets, vendor bottlenecks. Data: tickets + `vendor-score-*`. Effort S-M. Extends `maintenance-intelligence/risk.ts`.
8. **Walkthrough-video/photo -> villa knowledge** (Rocalyn film-a-walkthrough): upload video/photos of a villa, model extracts appliances/wifi/pool/instructions into a review list, staff tick what to keep, then published to guest concierge grounding and housekeeping checklist. "Nothing reaches guests until approved." Effort M. Extends `villa-guides`, `villa-handover`, `guest-ai-concierge`.
9. **Villa compliance & contract renewal radar** (PAM compliance + PropertyMe lease renewals, Bali-localised): permits (PBG/SLF/TDUP), insurance, land-lease end, owner management agreement end, pool/septic/fire-extinguisher servicing, work-permit/visa of staff (reuse `visa-watcher`), with 90/60/30 alerts + document upload. Effort S-M. Extends `documents/category-meta.ts`, `front-office/visa-watcher.ts`, notifications.
10. **Server-served playbooks + "Agent proposals" approval queue** (REMO): per-org policy (turnover times, comp policy, escalation rules) exposed as `get_playbook(topic)` to any AI client; AI writes land as proposals a manager approves in one inbox. Effort M. Extends org policy tables (turnover policy mig 0186, `comp-policy-checker.ts`) and `api/ai/output/[runId]`.

Honourable: owner monthly letter generator (S); month-end close checklist with open-items (M); bank-recon diagnostic hints (S); first-class villa Inspection flow with photo evidence (M).

---
## 4. Candidates to remove / simplify

None of the competitor patterns shows an Arconique module to be redundant. Observations only:
- **Do NOT build** trust-account three-way reconciliation, 1099/W-9, PRS-register readiness, deposit-scheme protection, tenant screening, rent DD tracking: all US/UK long-term-rental constructs; adding them would be over-build for Bali STR.
- **Do NOT build** AI voice-call-the-contractor (PAM): Bali ops are WhatsApp-native and we already own `lib/messaging`.
- Mild simplification: our in-app `operations-copilot` (8 read tools) and the 13+ `ai-agents` overlap conceptually with what an external AI client could do through MCP. Competitors (AppFolio = 1 tool `chat`, REMO = playbooks) show the winning pattern is **fewer, well-governed entry points**. Suggest funnelling the copilot and agents through ONE tool registry (the one the MCP will expose) rather than maintaining parallel lists. Not a removal, a consolidation.
- Pre-existing dead code noted in the 07 audit (`features/pricing/engine.ts runPricingEngine` zero callers; stub `turnover-monitor.ts`) remain removal/finish candidates, unrelated to these competitors.

---
## 5. Should Arconique ship its own Claude connector (MCP) + plugin?

**Verdict: YES, but as read-first v1, scoped and cheap; do not make it a P0 ahead of channel-manager/e-sign/offline-photo fixes.** Rationale:
- 9 of 17 products in this cluster ship one; AppFolio/Yardi/PropertyMe/Latchel prove demand is operator-side ("ask my portfolio"). Founders/owners/GMs in Bali already live in Claude/ChatGPT + WhatsApp; a connector turns our data into a daily-use surface without new UI. It also is a marketing/listing channel (Claude directory) and a plan-tier lever (AppFolio: Core=read, Plus/Max=read+write).
- Our assets make it cheap: strict org-scoping + `tenancy:guard`, existing service functions, an 8-tool allowlist in `operations-copilot`, API-key issuance exists (dev-OS) and `/api/oauth`/`/api/v1` conventions.
- Risks: tenancy (the project's repeated IDOR lesson: "use server"/new entry points surface cross-tenant leaks) -> every tool must derive org from the authenticated token, never from input; money tools must stay out; prompt-injection via guest messages/reviews reaching the model with write tools.

**Design**
- Transport: remote streamable-HTTP MCP at `os.arconique.com/mcp` (Next route, nodejs runtime). Auth: OAuth 2.1 per user (Supabase user -> org binding, as in provisioning notes), NOT shared API key; connect screen offers "Read-only" (default) vs "Read + safe writes". Org + role resolved server-side; honour existing RBAC (owner portal users get a separate, narrower scope later).
- Plugin (`.claude-plugin` repo, MIT): `.mcp.json` + 4 skills modelled on PropertyMe/PAM/REMO: `manage-portfolio` (glossary: villa/booking/turnover/owner statement; never show UUIDs; IDR formatting; dates), `daily-run` ("needs attention" recipe), `maintenance-triage`, `owner-statements-check`. Skills thin; rules fetched via `get_playbook(topic)` (REMO pattern). Include `who_am_i` + `list_organisations` + search-before-get + pagination rules.

**Tool set, v1 READ (safe, ship first)**
1. `who_am_i` (user, org, role, scopes)
2. `list_villas` / `get_villa` (status, owner, next arrival)
3. `search_bookings` / `get_booking` (dates, status, balances; guests PII minimised)
4. `get_arrivals_departures` (today / range) — reuse front-office board `features/front-office/room-board.ts`
5. `list_turnovers` (+ status/SLA) — `operations` turnover board
6. `list_maintenance_tickets` / `get_ticket` (SLA state, vendor, photos link) — `listMaintenanceTickets`
7. `list_tasks` — `listOperationTasks`
8. `get_operations_metrics` — existing `getOperationsMetrics`
9. `list_owner_statements` / `get_owner_statement` (period, net, status, disputes, warnings) — `owner-statements`, `statement-transparency`
10. `get_payout_status` (pending/stuck + reason)
11. `list_booking_conflicts`, `list_calendar_feeds` (channel sync health) — existing copilot tools
12. `get_attention_list` (the ranked inbox of idea #3; mirrors HomeLantern `get_action_surface`)
13. `get_playbook(topic)` / `get_handbook`
14. `search_guest_messages` / `get_thread` (read, redacted)

**Tool set, v1.5 SAFE WRITES (each = preview, `confirm=true`, `idempotency_key`, audit `actor=ai`)**
- `create_maintenance_ticket` (Latchel/HomeLantern equivalent), `add_ticket_note`, `resolve_task`, `defer_task` (Latchel), `create_task`
- `assign_turnover` (via `turnover-allocator` suggestion, apply only after confirm)
- `draft_guest_reply` / `draft_owner_update` -> lands in inbox as DRAFT (never sends) using `inbox-draft-actions.ts` (REMO "propose, manager approves")
- `add_internal_note_to_booking`
- `run_agent(agentCode)` for allowlisted read-only agents via `mgmt-agent-run-action.ts` (daily-digest, statement-anomaly)
**Forbidden in v1/v2:** approving/paying owner payouts, changing prices/rates, cancelling or editing bookings, changing roles/ACL, exporting bulk PII, anything touching PSP. (PAM/HomeLantern/Casapay all publish equivalent "cannot move money" statements.)

**Cheapest sequencing**
1. Week 1-2: extract the copilot tool registry into a shared module; add 8-10 read tools; OAuth + org binding; read-only toggle; audit rows. 2. Week 3: plugin repo + skills; test in Claude Code/Cowork with a seeded demo org. 3. Then writes (#4 contract), then submit to the Claude directory. Alternative ultra-cheap probe: AppFolio-style single `ask` tool that proxies to our existing operations copilot (same guardrails, allowlist already enforced) — ships in days, validates demand before the full tool surface.
- Not for now: public `/api/v1` expansion to guests/owners; ChatGPT-app parity (same MCP works).

---
## Gaps / unverifiable
- Onsite FM, Intelas, Chameleon/UpHome Control: no connector found; HomeLantern and MyOps tool lists are from third-party directory (unverified); AppFolio exact internal tools unknowable (single `chat`); Yardi page returned 403, used search summaries; "Tenant Replies" does not exist in grayskripko/marketing-skills.
- No code from any repo was executed or installed; only README/SKILL/.mcp.json read via the GitHub API.
