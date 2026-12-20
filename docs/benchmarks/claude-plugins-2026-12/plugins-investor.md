# Investor / capital / underwriting / market-data connector cluster — benchmark vs Arconique

Date 2026-12-20. Method: GitHub plugins read via `gh api` (README, SKILL.md, commands, references); closed connectors via WebSearch/WebFetch. Nothing installed or executed. Several closed products had NO public footprint (flagged below).

## 1. Per-product findings

### 1.1 InvestNext MCP (closed, early access)
- GP-side read-only MCP: Claude queries investors, funds, capital raises, scoped to the user's InvestNext permissions. Early access by application; general waitlist later (page undated).
- Data surfaces: commitments (and funds declined), last distribution + source project, IR CRM notes (incl. conversation that closed last commitment), last contact + stated interests/concerns, project exposure + which deals posted updates in last 30 days, **uncommitted capacity across active raises**.
- Flagship workflow "Investor Briefing AI": "Brief me on <investor> and make a tear sheet" -> one-page pre-call briefing (relationship summary, committed/passed funds, last distribution, open capacity, last contact, exposure with recent updates). Blog "Raise Room, powered by MCP" exists (not fetched).
- Idea value: **IR pre-call briefing from CRM + capital data** and raise-capacity view. No tool names published.
- Sources: https://www.investnext.com/blog/brief-me/ · https://www.investnext.com/mcp-early-access/ · https://www.investnext.com/?p=5025

### 1.2 Real Estate Private Equity by CH Co (github chopmix/real-estate-private-equity) — prompts only, no code, MIT-style
- 16 skills / 16 commands: repe-core (buy box, metrics, Excel standard, 20+ property playbooks), deal-sourcing, deal-screening (verdict + conviction score + **maximum bid** + deal log row), rent-roll-t12-analysis, market-intelligence, underwriting-model (firm template or built-to-standard, audited; "quick screen"), **jv-waterfall**, dd-checklist, site-visit-prep, **ic-memo**, asset-business-plan, asset-management-review, platform-ai-readiness, **liquidity-and-capital-needs** (13-week cash / project sources-and-uses, every inflow labeled Actual/Committed/Expected/Assumed, first-shortfall date, "covered cash" vs "incl. expected"), financing-decisions (term-sheet comparison), **decision-brief** (weekly principal brief: decision, recommendation, strongest alternative, owner, date, evidence).
- Financial methods encoded (references/metrics-and-formulas.md, waterfall-standard.md): IRR/XIRR, equity multiple, cash-on-cash, yield on cost, development spread (YoC - exit cap), profit on cost, peak equity, cost-to-complete, contingency remaining vs % complete, billed-vs-physical % complete, breakeven price, absorption/months of supply/presale %, DSCR/LTV/LTC/debt yield, **returns attribution** (NOI growth / cap-rate move / cash flow / leverage), max bid = price at which levered IRR meets hurdle. Waterfall standard: capital accounts per member/class, pref compounding choice, accrual from contribution dates, tier-fill logic, catch-up, **clawback/lookback**, fees ahead of waterfall + gross-to-net bridge, capital-call default remedies (dilution/penalty loan), test suite (investor + sponsor = cash each period; hurdle exactly filled => IRR equals hurdle; capital returned <= contributed).
- Playbooks `land-and-development.md` and `for-sale-housing.md` are directly relevant (sell-out model, breakeven price, presale %, months of supply, carry on unsold inventory).
- Sources: https://github.com/chopmix/real-estate-private-equity (plugin/skills/*)

### 1.3 Yardi Deal Manager — no public/indexed info found (WebSearch returned nothing). Treated as US CRE acquisition pipeline/deal-flow CRM. SKIP for lack of evidence.
### 1.4 Yardi Matrix (closed; marketplace listing; 33 tools)
- US multifamily market data. Tools: get_dataset_summary, validate_data_quality, search_properties, search_by_owner, fetch_property_unit_mix, fetch_property_demographics, fetch_financial_forecast, find_distressed_assets, calculate_risk_scores, loan_maturity_analysis, market_analysis, portfolio_market_comparison, best_demonstrated_practice, Portfolio_Performance_Benchmark_Comparison, Rent_Growth_Submarket_Comparison, role screens (Distressed, GSE Loan Watch, Late-Cycle Construction, Low DSCR, Maturing Loans 2yr).
- US-only data; nothing for Bali. Idea only: portfolio-vs-market benchmark. SKIP.
- Sources: https://claude.com/marketplace/connectors/yardi-matrix · https://www.yardi.com/news/press-releases/yardi-publishes-second-connector-bringing-yardi-matrix-to-claude/

### 1.5 Lev for Claude, Acquirepad, AveryGPT, lizo.ai, CREparser Deal Review / Lease Abstraction (Superdocs), Apartmentiq
- WebSearch found no public pages tying these to Claude (Lev, Acquirepad, AveryGPT, lizo.ai, CREparser, Superdocs: zero hits). Only generic category context: ApartmentIQ = daily unit-level US apartment rent/listing crawl (35M units) via https://aiforproptech.pages.dev/companies/keyway/. I did not fabricate tools. By category: Lev = CRE debt placement (US), CREparser = OM/rent-roll/lease extraction, Acquirepad = acquisition pipeline/underwriting. Only the document-extraction pattern (OM -> structured fields with source citation) is transferable. Recommend founder inspects these in the marketplace UI if wanted. Verdict SKIP (insufficient evidence + US-only).

### 1.6 Pencil Underwriting (github samlawhead/pencil-underwriting) — proprietary license; skills + remote MCP https://pencil.deals/api/mcp (account needed)
- 5 skills: pencil-intake (reconcile source docs, import inputs), pencil-acquisition, **pencil-development** (budget, construction timing, lease-up, stabilization), pencil-capital-structure (debt, refi, equity classes, waterfall; "distinguish property vs levered vs LP-net vs GP returns"), pencil-review (audit model, authorized repairs).
- MCP tools seen in references: budget_upsert (stable line IDs), update_development_config, add_unit_type, update_property_tax, update_assumption; development block returns budget per unit/GSF, sources & uses, YoC (trended/untrended), development spread, debt yield, **residual land value ladder + grid across exit cap x hard cost**, mezz tranche, pref equity, refi.
- Notable discipline: never invent a monthly draw schedule or dev IRR the engine did not produce; read back every write; separate committed actual from estimate cost; land price derived from land budget line.
- Sources: https://github.com/samlawhead/pencil-underwriting (skills/pencil-development/references/development.md)

### 1.7 EQUIRE (github agentic-assets/equire-plugin, MIT) — remote MCP https://www.equire.ai/mcp
- Skills: onboarding, deal-briefing (get_deal_briefing, search_deal_documents with cited excerpts), portfolio-triage (get_portfolio_rollup ranked by open risk, list_deal_health_issues, get_deal_activity this_week, compare_deals 2-5), **underwriting-what-if** (get_valuation_snapshot, simulate_valuation_scenario with multiplier/target per assumption, **run_sensitivity** one-at-a-time IRR-spread ranking over assumption/purchasePrice/seniorLtv/indexShiftBps/budgetScale/vacantLeaseUpDelayMonths, preview_debt_sizing LTV/LTC/DSCR/debt yield), listing-screening (Investment Mandates fit), market-research (runs only from an approved plan), investment-workflow (diligence items, review-item proposals), firm-brain, house-format (IC memo template).
- Governance idea: scenario runs save nothing; any change is staged for human approval; every figure carries source + "release basis"; write levels Read-only / Staged / Intake / Routine.
- Sources: https://github.com/agentic-assets/equire-plugin

### 1.8 DealFlowPro (github jbechtel-97/dealflowpro-mcp-server) — US multifamily, invite-only $79-399/mo
- Tools: analyze_deal (cap, DSCR, CoC, IRR, 0-100 DFP Score, max offer, yearly cashflows), score_deal, **reverse_calc** (max offer from target cap/CoC/DSCR/IRR + price-per-unit ceiling), market_data (flood zone, wetlands, income, job growth); remote adds list_my_deals, get_deal_analysis, get_my_criteria (buy-box), portfolio_summary. "Nothing assumed": missing expenses => NOI withheld with reason.
- Sources: https://github.com/jbechtel-97/dealflowpro-mcp-server

### 1.9 Cellect (github cellect-ai/agent-plugin, MIT) — free US public-data MCP
- Tools: markets_screen/benchmark_get/compare, zoning_envelopes_get (FAR, height, DU/acre, parking), environment_sites_screen, federal_fmr_get, pro_forma_quick_screen, us_approvals_path (permit steps + statutory clocks). Skills: diligence-site/market/zoning/housing, **underwriting-pro-forma-mf** (live inputs vs editable assumptions table, dev budget + S&U, stabilized Year-1 statement, untrended YoC, development spread, **3x3 sensitivity hard-cost x rent or exit cap -> YoC / residual land value**, caveats).
- US data only; the output format is the transferable part.
- Source: https://github.com/cellect-ai/agent-plugin

### 1.10 lotlytics (github daejung83/lotlytics-plugin)
- US metro scores (895 metros): get_market_summary, compare_markets; skills analyze-property, explore-state, find-markets, head-to-head, market-report, portfolio-check (diversification across 2-3 markets). US-only. SKIP (idea: "head-to-head" compare table).

### 1.11 IQland (github iqland-ai/iqland-claude-plugin) — US parcel/dev
- ~15 tools: find_parcel, overview, get_parcel_zoning, get_zoning_regulations, estimate_construction_cost, get_development_kpis, get_comparable_sales, smartbuild (buildable envelope -> plans -> valuation -> equity), appraisal (cost approach + comps + reconciled). Command /feasibility: shows negative equity explicitly, "what would change the answer". US-only data; the verdict-with-flip-conditions format is useful.
- Source: https://github.com/iqland-ai/iqland-claude-plugin

## 2. Mapping table

| Capability | Products | Our status (evidence) | Verdict |
|---|---|---|---|
| Waterfall engine (pref, hurdle, promote, tiers) | CH-RE jv-waterfall, Pencil cap-structure | HAVE: 7 rule types `src/lib/development/server/waterfall/waterfall-helpers.ts`, simulator `src/components/development/waterfall/waterfall-simulator.tsx` | ALREADY-BETTER on integration (rules drive real distributions); IMPROVE: add CH-RE test suite (tier filled => IRR = hurdle; capital returned <= contributed), clawback/lookback, catch-up check |
| Investor IRR / multiple / XIRR | CH-RE, DealFlowPro | HAVE: `src/features/investors/lp-fund-analytics.ts`, `server/investor/fund-analytics-queries.ts`, xirr-curve-chart on portal | ALREADY-BETTER (exact dated LP cashflows) |
| Gross-to-net bridge / returns attribution | CH-RE | MISSING (GP economics exists: `lib/investor-portal/gp-economics-queries.ts`, no bridge visual) | IMPROVE |
| AI investor Q&A draft with HITL | InvestNext, EQUIRE | HAVE: `lib/development/ai/investor-relations.ts`, `investor-qa-actions.ts` (draft/approve/edit/send, org-scoped, 4 languages) | ALREADY-BETTER on workflow; IMPROVE: ground answers in documents (RAG) + cite |
| AI quarterly investor update drafting | InvestNext ("insights"), EQUIRE house-format | PARTIAL: `features/ai-agents/investors/quarterly-narrator.ts` is a STUB returning empty; portal `q4-brief/page.tsx` renders a narrative; `AI_AGENT investor_copilot` outputs loader exists | ADOPT (top priority) |
| Pre-call investor briefing / tear sheet | InvestNext | MISSING (investors page `[code]` exists; no one-page IR brief) | ADOPT |
| Capital-raise pipeline / soft-circle / raise capacity | InvestNext, EQUIRE | MISSING (no prospect/soft-circle table found; commitments only: `development-os/commitments`) | ADOPT |
| Deal underwriting / feasibility for a new villa project | CH-RE, Pencil dev, Cellect, IQland | MISSING (no feasibility/pro-forma module; grep for feasibility/pro-forma/residual land hits only forecasts page). We have inputs: BoQ, budget, pricing rules, project-cycle, cashflow-forecast | ADOPT (top priority; our moat = real cost data feeds the model) |
| Residual land value / max bid / reverse calc | Pencil, CH-RE, DealFlowPro | MISSING | ADOPT inside feasibility |
| Sensitivity grid / tornado | Cellect 3x3, EQUIRE run_sensitivity, Pencil grid | MISSING for projects (waterfall simulator is single-scenario) | ADOPT |
| Scenario what-if that saves nothing | EQUIRE | PARTIAL: `server/cashflow` + `cashflow-forecast` page; no named scenarios | IMPROVE |
| Liquidity / funding gap (13-wk cash, covered vs expected) | CH-RE | PARTIAL: cashflow-forecast, `cfo/capital-calls`, `investor/forecast-cashflow-queries.ts`; no Actual/Committed/Expected labelling or first-shortfall alert | IMPROVE |
| Cost-to-complete, contingency vs % complete | CH-RE | HAVE-ish: change-orders, budget.ts, boq, investor `construction`/`costs` pages | ALREADY-BETTER (live transparency); IMPROVE: expose "contingency remaining vs % complete" KPI |
| Decision brief (decision/owner/date/evidence) | CH-RE | PARTIAL: executive-digest, risk-radar, decisions dir | IMPROVE (cheap) |
| Portfolio triage ranked by open risk | EQUIRE | PARTIAL: risk-radar, executive dashboards | IMPROVE |
| Document Q&A with citations / data-room | EQUIRE | PARTIAL: knowledge-base, document-understanding.ts; investor docs vault w/o view log (audit §3.3) | IMPROVE |
| OM/contract extraction | CREparser, Pencil intake | HAVE: `document-extraction-actions.ts`, `ai/document-understanding.ts` | SKIP |
| IC memo | CH-RE, EQUIRE house-format | MISSING (no investment-committee workflow; relevant only if Arconique raises per project) | IMPROVE-low: reuse as "project offering memo" |
| Capital accounts per investor | CH-RE | HAVE: `server/capital-account/*` | ALREADY-BETTER |
| Capital call default remedies | CH-RE | MISSING (late fees exist: `late-fees.ts`, not for investors) | SKIP now (no external investors yet) |
| Debt sizing DSCR/LTV/debt yield, refi, term sheets | EQUIRE, Pencil, Lev, CH-RE | MISSING | SKIP (villa projects equity+presale funded, not agency debt; at most LTC) |
| US market/comps/zoning/permit data | Yardi Matrix, Cellect, lotlytics, IQland, ApartmentIQ | n/a | SKIP (US only). Bali equivalent = own sales comps from `inventory`/`pricing_rules` |
| Presale / absorption / months-of-supply | CH-RE for-sale playbook | PARTIAL: sales + residual-inventory modules | IMPROVE (KPI strip) |
| Governance: AI saves nothing, stages for approval, cites source | EQUIRE, Pencil | HAVE pattern: HITL drafts + `ai-outputs/output-review-actions.ts` | ALREADY-BETTER; keep |
| KYC/AML, e-sign, payments | InvestNext (platform) | PARTIAL/MISSING (known, audit §3.3) | out of this cluster's scope |

## 3. Top 10 ideas to adopt

1. **Project Feasibility / Underwriting model (L).** Screen `development-os/feasibility` (new) + action `runFeasibility`. Inputs: land price+closing (IDR), unit mix (count, size, build $/m2), soft cost %, contingency %, FX, build months, sales plan (presale %, absorption/month, price/unit, instalment curve), financing (equity calls, optional LTC loan), sales cost %. Output: total cost, profit margin, profit on cost, peak equity, levered IRR/XIRR + multiple (reuse `features/investors/irr-tracker.ts`), breakeven price, residual land value at target margin, max bid (CH-RE "max bid = price where IRR meets hurdle"; Pencil residual ladder). Pre-fill build cost from our BoQ/actuals of past projects (moat). Extends `projects/new`, `boq`, `pricing`, `cashflow-forecast`. Output split into "live inputs vs editable assumptions" (Cellect).
2. **Sensitivity grid + tornado (M).** On feasibility and on existing projects: 3x3/5x5 grid (build cost x sale price -> IRR and profit margin), plus one-at-a-time ranking over price, build cost, delay months, absorption, FX (EQUIRE run_sensitivity, Cellect). Pure function over the model; saves nothing; "save as scenario" optional. Extends `cashflow-forecast`.
3. **Named scenarios on live projects (M).** Base/Downside/Upside overlays on cashflow forecast (EQUIRE simulate_valuation_scenario: multiplier or target per assumption). Feeds investor portal `forecasts` page (currently rolling-average extrapolation in `lib/investor-portal/forecasts.ts`) so investors see a downside range, not one line.
4. **AI quarterly investor update (M).** Implement the stub `features/ai-agents/investors/quarterly-narrator.ts`: pull construction progress (site-reports, milestones), cost vs budget, sales, cash, distributions, NAV; draft per-project letter in en/ru/id; HITL via existing `ai-outputs/output-review-actions.ts`; publish to portal `q4-brief` + WhatsApp/email. Rules from EQUIRE: every figure sourced, "preliminary" label, no invented numbers; sort facts vs estimates (CH-RE decision-brief). Extends `investor-copilot-queries.ts`.
5. **IR pre-call briefing / tear sheet (S).** Button on `development-os/investors/[code]`: one page (commitments, wallet, last distribution, open capacity, last contact, KYC status, open Q&A, recent project updates). Reuses data already read by `investor-relations.ts`. Export PDF/WhatsApp text.
6. **Capital-raise pipeline (M).** New `investor_prospects` + `raise_rounds` (target, min ticket, soft-circled, committed, wired). Kanban lead -> intro -> soft-circle -> commitment -> funded; "uncommitted capacity" KPI per project (InvestNext); auto-link to `commitments` on conversion. Extends `leads` stage-machine pattern (`lead-stage-machine.ts`) and cfo page.
7. **Document-grounded investor Q&A with citations (M).** Extend `generateInvestorDraft` to retrieve from project docs/knowledge-base (contracts, permits, monthly reports) and attach cited excerpts (EQUIRE deal-briefing/search_deal_documents). Also expose Q&A in portal `requests` page as "ask about this project" with answer routed through staff approval.
8. **Funding-gap / liquidity view with inflow status labels (S-M).** Tag each forecast inflow Actual / Committed (called) / Expected / Assumed; show "covered" vs "incl. expected" cumulative and the first-shortfall date; alert CFO to issue a capital call N weeks ahead (CH-RE liquidity). Extends `cashflow-forecast`, `cfo/capital-calls`, `server/investor/forecast-cashflow-queries.ts`.
9. **Waterfall test-suite + gross-to-net bridge (S).** Add invariants as unit tests/UI check on each distribution run (investor+GP=cash; capital returned <= contributed; tier exactly filled => IRR=hurdle), show investor "gross -> fees -> promote -> net" bridge in portal distribution detail, add clawback preview. Extends `waterfall-helpers.ts`, `distributions/[id]/page.tsx`.
10. **Weekly CFO/principal decision brief (S).** Generated from risk-radar + overdue calls + pending Q&A drafts + cost overruns: per item recommendation, strongest alternative, owner, date, evidence link (CH-RE decision-brief). Extends `executive-digest`.

Honorable: project "offering memo / IC memo" generator (IMPROVE-low) once feasibility exists; portfolio triage ranking across projects.

## 4. Candidates to remove / simplify
- None to remove outright from investor/CFO area; none of these products shows a feature we should drop. Simplify/flag only:
  - `src/features/ai-agents/investors/*` stubs (quarterly-narrator returns empty; also check call-reminder/wire-reconciler) duplicate the live `src/lib/development/ai/investor-relations.ts` path — either implement (idea 4) or delete to avoid dead agent registry entries. Duplicate `waterfall-calculator.ts`/`irr-tracker.ts` exist in both `src/features/ai-agents/investors` and `src/features/investors` (consolidate to one).
  - Investor portal forecast is rolling-average extrapolation (`lib/investor-portal/forecasts.ts`); "forecast" labelled without scenario range risks overpromising — replace via idea 3 rather than add more pages.
- Do NOT add: debt-sizing/DSCR, US market data, lease abstraction, multi-property-type playbooks — poor fit for Bali villa development.

## 5. Caveats
- Lev, Acquirepad, AveryGPT, lizo.ai, CREparser, Yardi Deal Manager, Apartmentiq: no authoritative public tool lists found; only category-level inference. InvestNext tool names not public (capabilities taken from vendor blog).
- Pencil and DealFlowPro are proprietary: take ideas, not text.
