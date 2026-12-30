import { redirect } from "next/navigation";
import { InvestorOverview } from "@/components/investor-portal/investor-overview";
import { getCurrentInvestorContext } from "@/features/investor-portal/investor-context";
import { getInvestorProjectCosts } from "@/features/investor-portal/investor-costs";
import { appYear } from "@/lib/timezone";
import { mapPoolAll } from "@/lib/db/map-pool";
import {
  getInvestorDashboard,
  getCapitalLedger,
  getYourInterest,
  getNavSeries,
  getInvestorDistributions,
  getConstructionProgress,
  getInvestorQuarterNarrative,
  getUpcomingCalls,
} from "@/features/investor-portal/investor-portal-queries";

export const metadata = { title: "Investor portal" };
export const dynamic = "force-dynamic";

export default async function InvestorPortalHomePage() {
  const ctx = await getCurrentInvestorContext();
  if (!ctx) redirect("/no-product-access?from=investor-portal");

  const [kpis, ledger, interest, nav, dists, construction, costs, calls, narrative] = await mapPoolAll([
    () => getInvestorDashboard(ctx.investorId).catch(() => null),
    () => getCapitalLedger(ctx.investorId, 8).catch(() => []),
    () => getYourInterest(ctx.investorId).catch(() => []),
    () => getNavSeries(ctx.investorId).catch(() => []),
    () => getInvestorDistributions(ctx.investorId).catch(() => []),
    () => getConstructionProgress(ctx.investorId).catch(() => []),
    () =>
      getInvestorProjectCosts({
        investorId: ctx.investorId,
        organizationId: ctx.organizationId,
      }).catch(() => []),
    () => getUpcomingCalls(ctx.investorId).catch(() => []),
    () => getInvestorQuarterNarrative(ctx.investorId).catch(() => null),
  ] as const, 4);

  return (
    <InvestorOverview
      investorName={ctx.investorName}
      kpis={kpis}
      ledger={ledger}
      interest={interest}
      nav={nav}
      dists={dists}
      construction={construction}
      costs={costs}
      calls={calls}
      narrative={narrative}
      year={appYear()}
    />
  );
}
