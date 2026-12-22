import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/dashboard/primitives";
import { BillingOverviewPanel } from "@/components/billing/billing-overview-panel";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getBillingOverview } from "@/features/billing/billing-overview";
import { getOrgUsageSummary } from "@/lib/billing/entitlements";
import { LIMIT_LABELS, usageLevel } from "@/lib/billing/entitlements-pure";
import { safeQuery } from "@/lib/development/safe-query";

export const metadata: Metadata = { title: "Billing · Settings · Development OS" };
export const dynamic = "force-dynamic";

const BILLING_ROLES = new Set(["super_admin", "director", "finance_manager"]);

export default async function DevOsBillingPage() {
  const ctx = await requireInternalUser();
  const orgId = await requireOrgId();

  if (!ctx.roles.some((r) => BILLING_ROLES.has(r))) {
    return (
      <DevelopmentShell>
        <div className="page-header"><div className="left"><h1>Billing</h1></div></div>
        <Card>
          <p className="text-[13px] text-ink-2">Billing is visible to company admins and finance managers.</p>
        </Card>
      </DevelopmentShell>
    );
  }

  const [{ sub, invoices }, usage] = await Promise.all([
    getBillingOverview(orgId),
    safeQuery("dev-billing.usage", getOrgUsageSummary(orgId), null),
  ]);

  return (
    <DevelopmentShell>
      <BillingOverviewPanel
        sub={sub}
        invoices={invoices}
        upgradeHref="/development-os/settings/billing/upgrade"
        breadcrumb={
          <>
            <Link href="/development-os">Development OS</Link> /{" "}
            <Link href="/development-os/settings">Settings</Link> / <span>Billing</span>
          </>
        }
      >
        <Card padding="default" className="flex flex-col gap-3">
          <h3>Plan usage</h3>
          {!usage || !usage.plan.hasSubscription ? (
            <p className="m-0 text-[13px] text-ink-3">
              {usage ? "No subscription yet, so no plan limits apply." : "Usage could not be loaded right now."}
            </p>
          ) : usage.exempt ? (
            <p className="m-0 text-[13px] text-ink-3">
              Complimentary plan: limits are not applied.
            </p>
          ) : (
            <ul className="m-0 p-0 list-none grid grid-cols-1 md:grid-cols-3 gap-3 text-[13px]">
              {usage.usage.map((u) => {
                const capped = u.defined && u.limit !== null;
                const level = capped ? usageLevel(u.current, u.limit) : "ok";
                return (
                  <li key={u.code} className="flex items-baseline justify-between gap-2">
                    <span>{LIMIT_LABELS[u.code].noun}</span>
                    <span className={`num tabular-nums ${level === "full" || level === "over" ? "text-danger" : ""}`}>
                      {u.current.toString()} / {capped ? u.limit!.toString() : "Unlimited"}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </BillingOverviewPanel>
    </DevelopmentShell>
  );
}
