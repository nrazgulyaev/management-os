import "server-only";

import { getCurrentUserContext } from "@/features/auth/permissions";
import { getOrgPastDue } from "@/features/billing/past-due";
import { PastDueBannerClient } from "./past-due-banner-client";

const ADMIN_ROLES = new Set(["super_admin", "director"]);

/** True when the banner will render for this user (admins of a past-due org). */
export async function pastDueBannerApplies(): Promise<boolean> {
  const ctx = await getCurrentUserContext().catch(() => null);
  const orgId = ctx?.appUser?.organizationId;
  if (!orgId || !ctx?.roles.some((r) => ADMIN_ROLES.has(r))) return false;
  return (await getOrgPastDue(orgId).catch(() => null)) !== null;
}

/** Wave 7 — "payment failed" strip for org admins while the subscription is past due. */
export async function PastDueBanner({ billingHref = "/dashboard/billing" }: { billingHref?: string } = {}) {
  const ctx = await getCurrentUserContext().catch(() => null);
  const orgId = ctx?.appUser?.organizationId;
  if (!orgId || !ctx?.roles.some((r) => ADMIN_ROLES.has(r))) return null;
  const pd = await getOrgPastDue(orgId).catch(() => null);
  if (!pd) return null;
  return (
    <PastDueBannerClient
      href={
        pd.hasStripeCustomer
          ? `/api/billing/portal${billingHref.startsWith("/development-os") ? "?from=dev" : ""}`
          : billingHref
      }
      label={pd.hasStripeCustomer ? "Update payment method" : "Open billing"}
      suspendOn={pd.suspendOn.toISOString().slice(0, 10)}
    />
  );
}
