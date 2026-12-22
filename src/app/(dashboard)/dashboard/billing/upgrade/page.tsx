/**
 * Plan-upgrade page (Management OS). The body lives in ./upgrade-view so the same
 * view is reachable under /development-os for Development OS workspaces.
 */
import type { Metadata } from "next";
import { UpgradeView, type UpgradeSearchParams } from "./upgrade-view";

export const metadata: Metadata = { title: "Upgrade plan · Billing" };
export const dynamic = "force-dynamic";

export default async function UpgradePage({
  searchParams,
}: {
  searchParams?: Promise<UpgradeSearchParams>;
}) {
  return <UpgradeView searchParams={searchParams} scope="mgmt" />;
}
