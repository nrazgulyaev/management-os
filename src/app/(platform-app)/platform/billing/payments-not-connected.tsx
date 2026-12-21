/**
 * Platform Billing — real configuration state band.
 *
 * Replaces the old static "Payments not connected" copy. Stripe subscription
 * checkout, the billing webhook (checkout.session.completed / subscription /
 * invoice events) and the dunning job all exist in code, so this band reports
 * what is ACTUALLY configured right now: the Stripe keys + webhook secret
 * (presence only — never values), how many public plan packagings have a Stripe
 * price id, and how many orgs have an active PSP connection (org-level money
 * rails: Xendit / Stripe). Nothing here claims money was collected.
 */

import { CreditCard } from "lucide-react";
import { and, countDistinct, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { paymentProcessorConnections } from "@/lib/db/schema/payment-processors";
import { planPackaging } from "@/lib/db/schema/subscriptions";
import { describePlatformBilling, type PlatformBillingState } from "@/lib/billing/platform-billing-state-pure";
import { safeQuery } from "@/lib/development/safe-query";

/** Real PSPs only — manual rails are not a payment provider. */
const REAL_PSP_PROVIDERS = ["xendit", "stripe"] as const;

async function loadState(): Promise<PlatformBillingState> {
  const state: PlatformBillingState = {
    checkoutKeys: Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PUBLISHABLE_KEY),
    webhookSecret: Boolean(process.env.STRIPE_BILLING_WEBHOOK_SECRET),
    pricedPackagings: 0,
    publicPackagings: 0,
    pspOrgs: 0,
  };
  const db = getDb();
  if (!db) return state;
  const [pk, psp] = await Promise.all([
    safeQuery(
      "platform-billing.packagingPrices",
      db
        .select({
          total: sql<number>`count(*)::int`,
          priced: sql<number>`count(*) filter (where ${planPackaging.stripeMonthlyPriceId} is not null or ${planPackaging.stripeAnnualPriceId} is not null)::int`,
        })
        .from(planPackaging)
        .where(and(eq(planPackaging.isActive, true), eq(planPackaging.isPublic, true))),
      [{ total: 0, priced: 0 }],
    ),
    safeQuery(
      "platform-billing.countConfiguredPspOrgs",
      db
        .select({ orgs: countDistinct(paymentProcessorConnections.organizationId) })
        .from(paymentProcessorConnections)
        .where(
          and(
            eq(paymentProcessorConnections.status, "active"),
            inArray(paymentProcessorConnections.provider, [...REAL_PSP_PROVIDERS]),
          ),
        ),
      [{ orgs: 0 }],
    ),
  ]);
  state.publicPackagings = pk[0]?.total ?? 0;
  state.pricedPackagings = pk[0]?.priced ?? 0;
  state.pspOrgs = psp[0]?.orgs ?? 0;
  return state;
}

export async function PaymentsNotConnectedBand() {
  const state = await loadState();
  const d = describePlatformBilling(state);
  const rows: Array<[string, string]> = [
    ["Stripe checkout keys", state.checkoutKeys ? "set" : "not set"],
    ["Billing webhook secret", state.webhookSecret ? "set" : "not set"],
    [
      "Packagings with a Stripe price",
      `${state.pricedPackagings} of ${state.publicPackagings} public`,
    ],
    [
      "Orgs with an active payment provider (Xendit / Stripe)",
      String(state.pspOrgs),
    ],
  ];
  return (
    <section
      aria-label="Platform billing configuration"
      className="rounded-3xl border border-dashed border-line-soft bg-muted/30 p-6 md:p-7 flex flex-col gap-4"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line-soft bg-surface">
          <CreditCard
            className={d.tone === "live" ? "h-4 w-4 text-success" : "h-4 w-4 text-ink-tertiary"}
            strokeWidth={1.75}
          />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-ink">{d.headline}</h2>
          <p className="text-xs text-ink-secondary leading-relaxed max-w-[72ch]">{d.detail}</p>
        </div>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {rows.map(([label, value]) => (
          <li
            key={label}
            className="rounded-2xl border border-line-soft bg-surface px-4 py-3 flex flex-col gap-1"
          >
            <span className="text-[13px] font-medium text-ink">{label}</span>
            <span className="text-xs text-ink-tertiary">{value}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
