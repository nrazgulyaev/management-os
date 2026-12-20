import "server-only";

import { getCurrentUserContext } from "@/features/auth/permissions";
import { getOrgBillingAccess } from "@/features/billing/access";
import { pastDueBannerApplies } from "@/components/billing/past-due-banner";

/** Stage 6 — warning during the 7-day grace before the company is closed. */
export async function BillingGraceBanner() {
  const ctx = await getCurrentUserContext().catch(() => null);
  const orgId = ctx?.appUser?.organizationId;
  if (!orgId) return null;
  // Admins of a payment-failed org already see the dedicated PastDueBanner.
  if (await pastDueBannerApplies().catch(() => false)) return null;
  const access = await getOrgBillingAccess(orgId).catch(() => null);
  if (access?.state !== "grace" || !access.lockAt) return null;
  const when = access.lockAt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  return (
    <div
      role="alert"
      className="w-full text-center text-[12px] py-1.5 px-4 bg-[var(--danger-weak,#fbe9e7)] text-ink border-b border-line-soft"
    >
      {access.reason === "trial_expired" ? "The trial has ended." : "The subscription is overdue."} Access
      to {access.orgName} closes on {when} — contact Arconique to renew.
    </div>
  );
}
