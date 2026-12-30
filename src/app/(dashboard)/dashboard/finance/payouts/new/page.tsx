import { WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { PayoutBatchForm } from "@/components/finance/payout-batch-add-button";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "New batch of payouts" };
export const dynamic = "force-dynamic";

export default function NewPayoutBatchPage() {
  return (
    <div className="work sheet-form">
      <WorkHead crumb={{ href: "/dashboard/finance/payouts", label: "Payouts to owners" }} title="New batch of payouts" lead="Payouts to several owners that you approve and pay together." />
      <WorkCard title="The batch">
        <PayoutBatchForm month={baliDate().slice(0, 7)} />
      </WorkCard>
    </div>
  );
}
