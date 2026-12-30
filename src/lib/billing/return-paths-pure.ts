/**
 * Where Stripe may send a customer back to. The client names which product it
 * started from; the path itself always comes from this list, never from input.
 */
export const BILLING_SCOPES = ["mgmt", "dev"] as const;
export type BillingScope = (typeof BILLING_SCOPES)[number];

const RETURN_PATHS: Record<BillingScope, { upgrade: string; portal: string }> = {
  mgmt: { upgrade: "/dashboard/billing/upgrade", portal: "/dashboard" },
  dev: {
    upgrade: "/development-os/settings/billing/upgrade",
    portal: "/development-os/settings/billing",
  },
};

export const billingScope = (value: unknown): BillingScope => (value === "dev" ? "dev" : "mgmt");

export const billingReturnPaths = (value: unknown) => RETURN_PATHS[billingScope(value)];

/** Platform whose address the paths above open on. */
export const billingPlatform = (value: unknown): "management" | "development" =>
  billingScope(value) === "dev" ? "development" : "management";
