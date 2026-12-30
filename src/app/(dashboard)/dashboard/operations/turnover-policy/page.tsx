import type { Metadata } from "next";
import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { getTurnoverPolicy } from "@/features/operations/turnover-policy";
import { hasPermission, getCurrentUserContext } from "@/features/auth/permissions";
import { TurnoverPolicyForm } from "@/components/operations/turnover-policy-form";

export const metadata: Metadata = { title: "Check-in and check-out times" };
export const dynamic = "force-dynamic";

export default async function TurnoverPolicyPage() {
  const [policy, ctx] = await Promise.all([
    getTurnoverPolicy(),
    getCurrentUserContext(),
  ]);
  const canWrite = ctx.mode === "demo" || hasPermission(ctx, "operations.write");

  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/operations/turnovers", label: "Turnovers" }} title="Check-in and check-out times" lead="The usual hours for every villa. A guest can still agree on another time in the booking." />
      {canWrite ? (
        <TurnoverPolicyForm policy={policy} />
      ) : (
        <WorkCard title="Now">
          <p className="case-text">{`Guests leave by ${policy.checkoutTime} and arrive from ${policy.checkinTime}. Cleaning gets at least ${policy.minTurnoverMinutes} minutes. Ask an administrator to change this.`}</p>
        </WorkCard>
      )}
    </div>
  );
}
