import type { Metadata } from "next";
import { Card } from "@/components/dashboard/primitives";
import { BillingOverviewPanel } from "@/components/billing/billing-overview-panel";
import { requireInternalUser } from "@/features/auth/permissions";
import { requireOrgId } from "@/features/auth/require-org";
import { getBillingOverview } from "@/features/billing/billing-overview";

export const metadata: Metadata = { title: "Billing" };
export const dynamic = "force-dynamic";

const BILLING_ROLES = new Set(["super_admin", "director", "finance_manager"]);

export default async function BillingPage() {
  const ctx = await requireInternalUser();
  const orgId = await requireOrgId();
  if (!ctx.roles.some((r) => BILLING_ROLES.has(r))) {
    return (
      <div className="flex flex-col gap-6">
        <div className="page-header"><div className="left"><h1>Billing</h1></div></div>
        <Card><p className="text-[13px] text-ink-2">Billing is visible to company admins and finance managers.</p></Card>
      </div>
    );
  }

  const { sub, invoices } = await getBillingOverview(orgId);
  return (
    <BillingOverviewPanel
      sub={sub}
      invoices={invoices}
      upgradeHref="/dashboard/billing/upgrade"
      breadcrumb="Settings · Billing"
    />
  );
}
