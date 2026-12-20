# Platform functional check + competitor comparison — 2026-12-20

Follow-up to `PLATFORM-COMPARATIVE-AUDIT-2026-07.md`. Three parts:

1. **Live page check** — every page of every app opened on prod (read-only, audit-bot account).
2. **Write-path check** — core create/pay/report flows run against a throwaway local Postgres (prod is never written to).
3. **Competitor benchmark** — Management OS, Development OS, investor portal vs the best-known tools (vendor marketing pages, Dec 2026; competitor cells are claims, not demos).

Legend: ✅ yes · 🟡 partial · ❌ no · ? not stated by the vendor.

---

## 1. Live page check (prod, read-only)

Method: Playwright as the audit bot on `app.arconique.com`. Every static `page.tsx` route of the app surfaces
(dashboard, development-os, owner, investor-portal, platform, buyer-portal, field, vendor, setup, book), then one real
instance of every dynamic route found through links, then any internal link that matched no route. Per page:
HTTP status, final URL, error-boundary / "not found" text, uncaught JS errors, any ≥500 response.
No buttons were clicked.

| | Count |
|---|---|
| Pages opened | **652** (496 static + 130 dynamic + 9 unmatched links + 17 manual project/villa sub-pages) |
| Pages with a crash, error boundary or 5xx | **0** |
| Uncaught JS errors | **0** |
| Pages slower than 15 s | **0** |
| Broken links found | **1** (fixed, see below) |

Findings:

| Page | What happened | Verdict |
|---|---|---|
| `/dashboard/finance/transparency/statements/[id]` → **Open owner view** | Linked staff to `/owner/statements/[id]`, which only resolves for the owner themself and never for drafts → **404 for every staff click** | **Bug — fixed in this PR**: button now opens the owner PDF (`/dashboard/finance/statements/[id]/pdf`), which is exactly what the owner receives |
| `/dashboard/integrations/calendar-feeds` | Shows `error: HTTP 404` on one feed | Not a bug: the external iCal URL configured on that feed returns 404; the page reports it correctly. Founder: replace or remove that feed URL |
| `/development-os/finance/tax-reports/export` | 400 | Not a bug: the crawler stripped the required `periodStart/periodEnd` query; the real menu link includes them |
| `*/export`, `*/pdf`, `*/brief` | Browser download | Expected (file downloads) |
| `/investor-portal/*` (18), `/buyer-portal/*` (7) | Redirect to `/dashboard/investors` / `/buyer-portal/login` | Expected: the audit bot is staff, not an investor/buyer. These portals were not opened as an investor/buyer |

**Not covered by the live check** (no instance reachable without creating data or holding a token):
guest booking-hold pages `/book/hold/[token]/*`, vendor token pages `/vendor/service/[token]`, investor/buyer detail
pages, field task detail, and ~45 detail pages whose list was empty for the bot's org (payroll runs, disputes,
guest-AI sessions, change-order/decision/risk/permit detail, etc.). Their list/new pages all opened fine.

---

## 2. Write-path check (local throwaway Postgres)

Method: real server actions called directly against a throwaway Postgres 16 (schema via `drizzle-kit push` + the SQL
migrations push skips), Supabase session stubbed, no external APIs. Harness + new scripts in `scripts/integration/`
(`_harness/`, `mgmt-write-flow.mts`, `dev-sales-flow.mts`, `investor-capital-flow.mts`). The new scripts assert the bugs
below on purpose, so they exit 1 until those are fixed.

| Flow | Result |
|---|---|
| Existing 10 integration scripts (capital-account, construction-gl, damage-finance, investor-kyc-esign, platform-impersonation, vendor-bills, retention, po-encumbrance, ai-scheduler, xendit-webhook) | **All PASS** (po-encumbrance script was stale — fixed to log in; retention/ai-scheduler need the SQL migrations locally) |
| Mgmt: villa → rate → booking → payment → owner statement → payout | **PASS** — statement math exact (gross − channel fee − tax 11% − reserve 3% − mgmt fee 25% = net; lines sum to net; regenerate idempotent) |
| Mgmt ops: task create → assign → complete; confirmed booking auto-creates checkout cleaning + arrival inspection | **PASS** (maintenance tickets: B2) |
| Dev sales: unit → reservation + deposit → contract → 30/70 instalments → sign → pay → AJB | **PASS** happy path (AJB correctly blocked until paid); B6–B8 |
| Construction money: budget → PO encumbrance → vendor bill → retention → GL | **PASS** |
| Investor: capital call → drawdown → distribution → capital account | **PASS** pro-rata + no double-credit; B9, B10, D1 |
| Tenancy: org B acting on org A's ids | Edits of A's existing rows all **rejected** ✅; but B can *attach new records* to A's ids (B1–B5) |

Bugs found (all reproduced locally):

| # | Severity | Where | What |
|---|---|---|---|
| B1 | high | `features/bookings/actions.ts` `createBookingAction` | Villa not checked against caller's org → another tenant can book your villa and block your calendar |
| B2 | high | `features/operations/actions.ts` `createMaintenanceTicketAction` | Villa/project/booking not org-checked; a ticket with none of them is unreachable even to its creator |
| B3 | medium | `features/operations/actions.ts` task / service-request / preventive / damage create | `villaId`/`projectId` from the form not org-checked |
| B4 | medium | `features/finance/actions.ts` `createPayoutLineAction` | `ownerId`/`payoutMethodId` not org-checked |
| B5 | medium | `lib/development/server/reservation-actions.ts` `createReservation` | `contactId` not org-checked |
| B6 | medium | same file | Duplicate-reservation friendly message never fires (drizzle error wrapper) → user sees raw SQL |
| B7 | medium | `lib/development/server/contract-actions.ts` | "Lock unit type/price on signing" updates `unit_development_meta`, which nothing ever creates → silent no-op |
| B8 | medium | instalment desk + settlement | Paying an instalment never marks its buyer invoice paid |
| B9 | **high, money** | `lib/development/server/distribution-actions.ts` `executeDistribution` | Two capital-return distributions each sized to full outstanding capital both execute → returned 180k on 100k drawn |
| B10 | high | `lib/development/server/capital-call-actions.ts` | Call ref `CC-<6 chars of project name>-<n>` is globally unique → two projects with similar names (any tenant) collide and one can never issue a call |

Design issues (need a founder decision, not fixed blindly):
- **D1** — a capital call marked *received* never reaches the investor wallet/capital account; only the separate drawdown path does. Distributions read the wallet, so they'd allocate $0. The two flows should be linked.
- **D2** — owner statement deducts channel fee only; cleaning and payment-processing fees on the booking are not deducted. Policy question: who bears them?
- **D3** — statements include confirmed bookings even if the guest payment wasn't recorded yet.
- **D4** — the reservation deposit is not credited against instalment 1; `statement_periods` is shared across tenants.

---

## 3. Competitor benchmark

### 3.1 Management OS (villa / vacation-rental management + guests)

Compared with: Guesty, Hostaway, Lodgify, Hostfully, OwnerRez, Track, Streamline, Breezeway, Enso Connect / Duve, PriceLabs, Rentals United.

| Capability | Us | Guesty | Hostaway | Hostfully | OwnerRez | Track | Streamline | Breezeway | Enso/Duve |
|---|---|---|---|---|---|---|---|---|---|
| OTA two-way channel sync | 🟡 iCal in+out live; API providers coded but **simulated** (no creds) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Unified guest inbox | 🟡 providers built (WhatsApp/SMS/email/IG/Telegram); mgmt inbox UI thin | ✅ | ✅ | ✅ | 🟡 | 🟡 | ? | 🟡 | 🟡 |
| Dynamic pricing | 🟡 rules; no comp-set; no OTA push | ✅ | ✅ | ? | ? | ? | ? | — | — |
| Direct booking + card payment | 🟡 holds/deposits; **PSP deferred** (manual mark-paid) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | — | — |
| Owner statements | ✅ multi-owner splits, dispute→supersede, sum invariant | ✅ | ✅ | ✅ | ✅ premium | ✅ | ✅ | — | — |
| Owner payouts | 🟡 mark-paid, no bank rail | ✅ | ✅ | ✅ | ✅ | ✅ batch ACH | ✅ ACH | — | — |
| Owner portal | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ +app | 🟡 | — | — |
| Trust / client-funds accounting | ❌ | ✅ | ? | ❌ | ❌ | ✅ | ✅ | — | — |
| Housekeeping / maintenance | ✅ turnovers, policy, checklists, preventive; 🟡 SLA alert stub | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 | ✅ best | — |
| Guest app / guidebook / upsells | ✅ `/stay` app, services & orders, offline | ✅ | ✅ | ✅ | ? | ? | ✅ | ✅ | ✅ |
| Guest ID / KYC, smart locks | ❌ OTP only; locks not integrated | ✅ | ? | ✅ devices | ? | ? | ✅ | ✅ | ✅ |
| AI | ✅ RAG concierge; ❌ AI inbox replies | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Indonesia (BPJS/PPh21 payroll, IDR, Xendit) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Native mobile apps | 🟡 PWA | ✅ | ✅ | ✅ | ? | ✅ | ✅ | ✅ | web |

Indicative pricing: OwnerRez $40/mo (1 property) → $1,472 (500); PriceLabs $9.99–19.99/listing; Breezeway from $19.99/home;
Guesty / Hostaway / Track / Streamline quote-only.

**Ahead:** owner-share economics (splits, disputes, payout pause); Indonesia payroll + IDR; one tenant spanning
management → construction → sales → investors; WhatsApp-native capture; owner-chargeable damage attribution.

**Gaps — P0:** live OTA sync (aggregator partner such as Rentals United is the fastest route); card capture (Xendit, at launch).
**P1:** mgmt-side unified inbox UI; owner payout rail + year-end owner tax statement; guest ID check + smart-lock codes;
turnover SLA alerts (monitor is a stub); dedicated inspection flow; reservations API for third parties; trust ledger (check if Indonesian law requires it).

### 3.2 Development OS (construction + developer sales)

Compared with: Procore, Buildertrend, Fieldwire, Autodesk Build (Forma), Oracle Aconex/Primavera, Yardi, Dubai off-plan CRMs (PropSpace, Covercy Prime).

| Capability | Us | Procore | Buildertrend | Fieldwire | Autodesk | Yardi | Off-plan CRMs |
|---|---|---|---|---|---|---|---|
| Gantt / lookahead | ✅ | ✅ | ✅ | 🟡 | 🟡 | 🟡 | ❌ |
| Daily logs / photos / offline | 🟡 PWA + WhatsApp | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| RFIs / submittals | 🟡 manual | ✅ +AI agents | 🟡 | 🟡 | ✅ | 🟡 | ❌ |
| Punch list / QA-QC | 🟡 via coordination → QA-QC | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Budgets / cost codes / BOQ | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ❌ |
| Change orders | 🟡 cost impact stored; no budget propagation found | ✅ | ✅ | ❌ | ✅ | ✅ | ❌ |
| PO encumbrance, vendor bills, 3-way match, retention, GL | ✅ (new since July) | ✅ | 🟡 | ❌ | 🟡 | ✅ | ❌ |
| Drawings markup / BIM | 🟡 pins only, no markup/BIM | ✅ | 🟡 | ✅ | ✅ | ❌ | ❌ |
| Unit inventory + pricing | 🟡 | ❌ | ❌ | ❌ | ❌ | 🟡 | ✅ |
| Reservations, contracts, instalments, AJB revenue | ✅ | ❌ | ❌ | ❌ | ❌ | 🟡 | 🟡 |
| Buyer portal | ✅ (no selections/upgrades) | 🟡 | ✅ +selections | ❌ | ❌ | 🟡 | 🟡 |
| Handover to operations | ✅ straight into Management OS | ❌ | 🟡 | 🟡 | 🟡 | ✅ | ❌ |
| CRM + marketing attribution | ✅ attribution; 🟡 pipeline; ❌ sequences | ❌ | 🟡 | ❌ | ❌ | 🟡 | ✅ |
| E-sign / KYC | ❌ typed-name consent only | 🟡 | ✅ | ❌ | ❌ | 🟡 | 🟡 |
| Accounting connectors | 🟡 internal GL only | ✅ | ✅ QuickBooks | 🟡 | ✅ | ✅ | 🟡 |

Indicative pricing: Fieldwire free → ~$39–104/user; Autodesk ~$135–165/user (third-party); Procore, Buildertrend, Yardi quote-only.

**Ahead:** the only tool here that covers build cost → off-plan sales → instalments → AJB → investors → handover to
operations in one system; Indonesian sales ledger (price-lock, tax-bearer split, AJB-gated revenue); WhatsApp field capture.
Construction money chain is now at **parity** with Procore/Yardi (not a lead).

**Gaps — P0:** drawing markup (clouds/text/measure on sheets); change orders must move budget + commitments (verify, then fix);
a real punch-list (mobile, photo, assignee, verify-close).
**P1:** e-sign + KYC; single unit-availability model; offline-first field sync; Jurnal/Xero/QuickBooks connector;
cost-to-complete forecast; inventory valuation; buyer selections/upgrades; lead nurture sequences.

### 3.3 Investor portal (capital / investor relations)

Compared with: Juniper Square, AppFolio Investment Manager, Agora, InvestNext, Yardi Investment Manager, Carta Fund Admin, Covercy, Cash Flow Portal; Bali/Dubai fractional platforms (GORO, PRYPCO, Deed) noted.

| Capability | Us | Juniper Sq | AppFolio IM | Agora | InvestNext | Yardi IM | Carta | Covercy |
|---|---|---|---|---|---|---|---|---|
| Live construction-cost transparency | ✅ every cost until completion | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Capital calls | ✅ (receipt = flag; verify it credits the wallet) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Distributions + waterfall | ✅ 7 rule types (hurdle, tiered promote…) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| NAV / forecasts / quarterly brief | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| KYC / accreditation | 🟡 manual KYC review; no AML/accreditation | ✅ | ✅ | ✅ | ✅ add-on | ? | ✅ | ? |
| Subscription docs + e-sign | ❌ | ✅ | ✅ | ✅ | ✅ | ? | ✅ | ? |
| Payments (bank/VA) | ❌ manual | ✅ | ? | ✅ | ✅ | ? | ✅ | ✅ |
| Investor tax statements | 🟡 withholding register; nothing investor-facing | ✅ | ✅ | ? | ? | ✅ | ✅ | ? |
| Document vault / data room | 🟡 vault; no data room / view log | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Investor CRM / fundraising pipeline | ❌ | ✅ AI | ✅ | ✅ | ✅ | ✅ | ? | ✅ |
| White-label | 🟡 | ✅ | ✅ | ✅ | ✅ | ✅ | ? | ? |

Indicative pricing: Cash Flow Portal from $99/mo; Covercy ~$500/entity/mo; Agora from ~$600–750/mo; AppFolio IM ~$650/mo (unverified); others quote-only.

**Ahead:** cost transparency (no LP-portal vendor markets it); development + operations data in the same tenant;
Indonesia fit; WhatsApp investor Q&A; co-ownership of unsold villas (Arconique + co-investor shares).

**Gaps — P0:** e-sign on subscription/commitment docs; confirm capital-call receipt credits the wallet + bank ledger;
per-investor capital-account statement + withholding certificate (Indonesian equivalent of a K-1);
investor classification + vendor KYC/AML.
**P1:** investor CRM / soft-circle pipeline; Xendit VA for calls + bank payouts for distributions;
data room with view log; investor-visible waterfall breakdown; investor bank-account self-service with GP approval.

---

## 4. Cross-cutting — what every category has and we don't (yet)

1. **E-sign + KYC** (all three products) — known gap; candidate vendor Privy.id (Indonesia).
2. **Payment capture** (guests, buyers, investors) — deferred by decision to launch; Xendit (VA/QRIS/e-wallets), Stripe for international.
3. **Live OTA channel sync** — code exists, simulated until real credentials / aggregator partner.
4. **Native apps** — PWA today; competitors ship iOS/Android.
5. **Accounting connectors** — internal GL is solid; no Jurnal/Xero/QuickBooks export.

## 5. Where Arconique is genuinely ahead

- One tenant for the full villa lifecycle: land → build → sell off-plan → instalments → handover → rental operations → owner statements → investor reporting. Every competitor is a point tool for one stage.
- Investor cost transparency during construction.
- Owner-share economics (multi-owner splits, disputes with payout pause).
- Indonesia-native: BPJS/PPh21 payroll, IDR minor units, AJB revenue recognition, Xendit rails, WhatsApp everywhere.
