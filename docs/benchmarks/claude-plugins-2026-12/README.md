# Claude real-estate plugins benchmark — 2026-12-20

The founder sent ~110 real-estate connectors/plugins from the Claude marketplace. ~65 are out of scope
(country data feeds for US/TW/KR/PL/CH/NZ…, coworking, roofing, flood maps). ~45 overlap with our products
and were analysed — open-source ones from their GitHub source (README, SKILL.md, MCP tool definitions),
closed ones from public pages only (lower confidence; marked in each report).

| Cluster | Report |
|---|---|
| Property management / ops / maintenance / guests / finance (AppFolio Realm-X, Yardi Virtuoso, PropertyMe, PAM, Latchel, HappyCo, fixRAgent, Casapay…) | [plugins-pm.md](plugins-pm.md) |
| Developer sales / CRM / transactions (Nogbase, Sakneen, Vesturium, Market Map by Bali Leads, Lofty, EZeeTC, Follow Up Ace…) | [plugins-devsales.md](plugins-devsales.md) |
| Investors / capital / underwriting (InvestNext, RE Private Equity by CH Co, Pencil, EQUIRE, Yardi Matrix…) | [plugins-investor.md](plugins-investor.md) |

## What these products actually are

Mostly **thin AI layers over an existing system**: a remote MCP connector (5–60 tools) plus 4–16 SKILL.md
playbooks. The value to copy is (a) the *workflows* their playbooks encode and (b) their *AI write-safety
conventions* — not new modules. The trend itself matters: AppFolio, Yardi, InvestNext, PropertyMe all now
let customers run their system from Claude. We don't.

## Where we are already ahead

Owner-statement integrity (splits, disputes, sum invariant), 7-rule waterfall + exact XIRR + capital accounts,
investor construction-cost transparency, RAG concierge, approve-before-send investor Q&A, turnover allocation,
marketing attribution (none of the sales plugins has it), one tenant across build → sell → operate → invest.

## Adopt — consolidated, ranked

| # | Idea | Product | Size | Source pattern |
|---|---|---|---|---|
| 1 | **Arconique OS connector for Claude (MCP)** — read-first (~14 tools: villas, bookings, arrivals, turnovers, tickets, statements, payout status, attention list, units, buyers, capital calls); v1.5 drafts-only writes | all | L | AppFolio, Yardi, Latchel, Nogbase, InvestNext |
| 2 | **AI write-safety contract** for every AI action: preview → `confirm` → idempotency key → audit actor `ai`; money/pricing/ACL never writable by AI | all | M | Casapay, PAM, Nogbase |
| 3 | **Make the stub agents real** (lead-scorer, stage-stale-watcher, offer-drafter, quarterly-narrator, turnover-monitor) or hide them — today they return zeros/empty | Dev + Mgmt | M | — |
| 4 | **Lead nurture sequences** (stop-on-reply, opt-out, WhatsApp/email) + speed-to-lead SLA | Dev | L | Follow Up Ace, Lofty, Knips |
| 5 | **Deal Room checklist per sale**: reservation → PPJB → instalments → AJB → handover, gates + key-date countdowns (Indonesian business days) | Dev | L | EZeeTC, Nogbase |
| 6 | **Unit availability board** (stacking plan) with holds + bulk status; tokenised shareable offer link that re-prices instalments | Dev | M | Nogbase, Sakneen |
| 7 | **Project feasibility model**: land + build (pre-filled from BoQ) + sale prices → XIRR, profit on cost, breakeven, max land bid; sensitivity grid + Base/Downside/Upside scenarios feeding investor forecasts | Dev + Investor | L | RE PE by CH Co, Pencil, EQUIRE |
| 8 | **AI quarterly investor update** (en/ru/id, approve before send) + investor pre-call brief | Investor | M | InvestNext, CH Co |
| 9 | **Photo maintenance triage** with EMERGENCY / TODAY / THIS WEEK / WHENEVER tied to our SLA (after the offline-photo fix) | Mgmt | M | fixRAgent, Latchel, HappyCo |
| 10 | **"Needs attention" ranked inbox** + "why is this payout stuck" explainer + commitments extracted from concierge chats | Mgmt | M | AppFolio, PAM |
| 11 | **Sales "My Day"** page/digest and one-card post-call debrief | Dev | S–M | Client Keeper, Lindero |
| 12 | **Capital-raise pipeline** (soft-circles, uncommitted capacity per project) + funding-gap view (Actual/Committed/Expected/Assumed) | Investor | M | InvestNext, CH Co |
| 13 | **Villa compliance radar** (permits, leases, insurance, staff visas expiry) | Mgmt | S | PropertyMe, PAM |
| 14 | **Market Map by Bali Leads** as a rental-demand *signal* (5-tool public MCP, Telegram-derived, 14 Bali areas, no sale prices) — 1-day spike, no hard dependency | Dev + Mgmt | S | Market Map |

## Remove / simplify

- Stub AI agents that show fake zeros (see #3) — implement or hide.
- Duplicates: `marketing/performance` vs `marketing/manager-performance`; `conversions` → fold into `attribution`;
  `waterfall-calculator.ts` / `irr-tracker.ts` exist in both `src/features/ai-agents/investors` and `src/features/investors`.
- Dev OS `/channels` (villa OTA channel manager) likely belongs only to Management OS — confirm product separation, then hide.
- Rename Dev OS "inventory" (warehouse stock) to avoid confusion with sellable units.
- Consolidate the in-app copilot + 13 agents onto one tool registry (the same one the MCP connector would expose).

## Skip (doesn't fit Bali villas)

US trust accounting / 1099, tenant screening, deposit schemes, DSCR / debt sizing, lease abstraction,
US/AU/EU market-data feeds, AI voice calls to contractors.
