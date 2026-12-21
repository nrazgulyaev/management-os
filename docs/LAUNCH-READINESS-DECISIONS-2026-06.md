
---

## Investor distributions: PPh withholding is NOT deducted automatically — DEFERRED (decided 2026-12-21)

**Status: open, fix later (founder decision 2026-12-21: "leave as is, record it, fix later").**

- Today a distribution is credited to the investor wallet **gross** (`distribution_allocations` → `investor_wallets` / `wallet_transactions`). There is no tax column and no automatic PPh withholding on investor payouts.
- The investor capital statement (wave 9, PR #417) shows a withholding summary only from PPh rows someone records manually in `dev_transactions` with the investor as counterparty; otherwise it says "none recorded".
- **To fix later:** decide the rule (PPh article/rate per investor type — individual vs company, resident vs non-resident, treaty rates), then withhold at distribution time: credit net to the wallet, post the tax to a payable account in the GL, write the withholding row the certificate reads, and show gross / tax / net in the portal. This changes money flow → needs founder sign-off on the rates before building.
- **Update (wave 10, migration 0238):** the classification data withholding will need now exists in `investor_classifications` (individual/company, resident/non-resident, tax-residency country, accredited/professional + evidence, PEP self-declaration, source of funds). GP-editable in Dev OS → investor → "Payout account approval & investor classification", read-only for the investor. Note: `investor_classifications.tax_residency_country` duplicates `investors.tax_residency` — pick one source of truth before building withholding.

## Cron → ledger-engine convergence (the replay found 3 blockers — your call) — added 2026-06-16

The configurable ledger engine can now reproduce the formula cron (`revenue_source='bookings'` + formula tax/reserve/mgmt). A replay test (`tests/statement-cron-replay.test.ts`) compared the two engines' net on identical data — it **converges on the simple case but diverges** on three points, so the monthly cron was **NOT repointed** (it still runs `statement-generation.ts`). To flip it, decide:

1. **Expense sources.** The formula cron deducts BOTH `dev_transactions` (opex/capex/cogs) AND posted owner-chargeable `expense_lines`. The engine's `bookings` path currently deducts only `dev_transactions`. **Q: should the bookings path also pull `expense_lines`?** (If yes, I port `loadOwnerChargeableExpenseLines` into it.)
2. **Statement granularity.** The cron generates per **(owner, villa)** and rounds tax/reserve/mgmt on **each villa's** gross. The ledger engine generates per **(owner, period)** and rounds once on the **summed** gross. For a multi-villa owner these round differently (a few minor units). **Q: is per-owner-per-period the canonical granularity (one statement per owner/month) — or keep per-villa?**
3. **Rounding.** Formula uses float `Math.round`; the engine uses BigInt half-up. Identical at realistic amounts; they differ only past 2^53 minor units (astronomically large). **Q: accept BigInt half-up as canonical?** (Recommended — exact.)

Once you answer (1)–(3), the replay can be made exact and the cron flipped onto the one configurable engine. Until then both run, with the engine driving the "Issue statement" / canonical path.

### Known config foot-guns (documented, not bugs)
- `revenue_source='bookings'` yields an empty statement for a **pool-only** owner (no villa share) — only set it where owners hold villa shares. Default `ledger` is unaffected.
- Custom-deduction scope precedence resolves independently of the settings-row precedence (owner's custom rows if any, else project's, else org's) — an owner-level settings row without owner-level custom deductions still gets the project/org custom deductions.

---
