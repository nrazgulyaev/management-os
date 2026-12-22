/**
 * Development OS plan picker — reuses the shared UpgradeView so a Dev OS workspace
 * never has to leave /development-os to change its plan.
 */
import type { Metadata } from "next";
import { DevelopmentShell } from "@/components/development/development-shell";
import { requireInternalUser } from "@/features/auth/permissions";
import {
  UpgradeView,
  type UpgradeSearchParams,
} from "@/app/(dashboard)/dashboard/billing/upgrade/upgrade-view";

export const metadata: Metadata = { title: "Upgrade plan · Billing · Development OS" };
export const dynamic = "force-dynamic";

const BILLING_ROLES = new Set(["super_admin", "director", "finance_manager"]);

export default async function DevOsUpgradePage({
  searchParams,
}: {
  searchParams?: Promise<UpgradeSearchParams>;
}) {
  const ctx = await requireInternalUser();
  if (!ctx.roles.some((r) => BILLING_ROLES.has(r))) {
    return (
      <DevelopmentShell>
        <div className="page-header"><div className="left"><h1>Upgrade plan</h1></div></div>
        <p className="text-[13px] text-ink-2">Plan changes are available to company admins and finance managers.</p>
      </DevelopmentShell>
    );
  }
  return (
    <DevelopmentShell>
      <UpgradeView searchParams={searchParams} scope="dev" />
    </DevelopmentShell>
  );
}
