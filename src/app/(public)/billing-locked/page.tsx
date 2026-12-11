import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCurrentUserContext } from "@/features/auth/permissions";
import { getOrgBillingAccess } from "@/features/billing/access";
import { CompanySwitcher } from "@/components/layout/company-switcher";

export const metadata = { title: "Access paused" };
export const dynamic = "force-dynamic";

const fmt = (d: Date | null) =>
  d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;

/**
 * Stage 6 — lock screen. Reached from enforceProductAccess /
 * enforcePortalProduct when the company's subscription lapsed more than
 * 7 days ago. Staff and client-portal users of that company land here.
 */
export default async function BillingLockedPage() {
  const ctx = await getCurrentUserContext();
  let orgId = ctx.appUser?.organizationId ?? null;
  if (!orgId) {
    // Buyers sign in without staff membership — resolve their company.
    const { getBuyerSession } = await import("@/lib/buyer-portal/session");
    orgId = (await getBuyerSession().catch(() => null))?.organizationId ?? null;
  }
  const access = orgId ? await getOrgBillingAccess(orgId) : null;
  const locked = access?.state === "locked";
  const isAdmin = Boolean(ctx.isOrgAdmin || ctx.isSuperAdmin);
  const paidThrough = fmt(access?.paidThrough ?? null);

  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6 py-16">
      <div className="max-w-md w-full">
        <div className="rounded-md border border-line-soft bg-surface p-8 flex flex-col gap-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-sm bg-warning-weak flex items-center justify-center">
              <Lock className="w-5 h-5 text-warning" strokeWidth={1.75} />
            </div>
            <h1 className="text-display text-xl font-medium text-ink">
              {locked ? "Access paused" : "Access is open"}
            </h1>
          </div>

          {locked ? (
            <>
              <p className="text-sm text-ink-secondary leading-relaxed">
                Access to <strong className="text-ink">{access?.orgName}</strong> is paused because
                the subscription
                {paidThrough ? ` ended on ${paidThrough}` : " is not active"} and the 7-day grace
                period has passed. This applies to the whole company, including the owner,
                investor and buyer portals. No data has been deleted.
              </p>
              <p className="text-sm text-ink-secondary leading-relaxed">
                {isAdmin
                  ? "To restore access, contact Arconique to renew your subscription. Access reopens as soon as the payment is recorded."
                  : "Please contact your company administrator — access reopens as soon as the subscription is renewed."}
              </p>
            </>
          ) : (
            <p className="text-sm text-ink-secondary leading-relaxed">
              Your company&apos;s access is active.
            </p>
          )}

          <CompanySwitcher />

          <div className="flex items-center gap-2 pt-2 flex-wrap">
            <form method="post" action="/auth/sign-out">
              <Button type="submit" variant="secondary">
                Sign out
              </Button>
            </form>
            {!locked && (
              <Button asChild variant="ghost">
                <Link href="/dashboard">Continue</Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
