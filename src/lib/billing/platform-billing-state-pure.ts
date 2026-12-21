/** Pure: what the platform billing console says about Stripe config. No I/O. */

export interface PlatformBillingState {
  checkoutKeys: boolean;
  webhookSecret: boolean;
  pricedPackagings: number;
  publicPackagings: number;
  pspOrgs: number;
}

/** Pure: the single honest headline + tone for the band. */
export function describePlatformBilling(s: PlatformBillingState): {
  tone: "live" | "partial" | "off";
  headline: string;
  detail: string;
} {
  const priced = s.publicPackagings > 0 && s.pricedPackagings > 0;
  if (s.checkoutKeys && s.webhookSecret && priced) {
    return {
      tone: "live",
      headline: "Subscription billing configured",
      detail:
        "Stripe checkout keys and the billing webhook secret are set, and plan packagings carry Stripe price ids. Subscription state changes arrive through the webhook; failed payments are tracked in the dunning list below. Live charges still depend on the Stripe account being in live mode.",
    };
  }
  if (!s.checkoutKeys && !s.webhookSecret) {
    return {
      tone: "off",
      headline: "Stripe is not configured on this deployment",
      detail:
        "STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY and STRIPE_BILLING_WEBHOOK_SECRET are not set, so upgrade checkout returns 503 and no webhook events can be verified. The checkout, webhook and dunning code is in place and activates once these are set.",
    };
  }
  const missing: string[] = [];
  if (!s.checkoutKeys) missing.push("checkout keys (STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY)");
  if (!s.webhookSecret) missing.push("billing webhook secret (STRIPE_BILLING_WEBHOOK_SECRET)");
  if (!priced) missing.push("Stripe price ids on plan packagings");
  return {
    tone: "partial",
    headline: "Subscription billing partly configured",
    detail: `Missing: ${missing.join("; ")}. Until these are set, upgrades or webhook-driven state changes will not work end to end.`,
  };
}

