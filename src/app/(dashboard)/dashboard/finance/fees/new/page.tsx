import { WorkHead } from "@/components/dashboard/work-page";
import { LedgerForm } from "@/components/finance/ledger-form";
import { ledgerPlaces } from "@/components/finance/ledger-places";

export const metadata = { title: "New fee" };
export const dynamic = "force-dynamic";

export default async function NewFeePage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/fees", label: "Fees" }} title="New fee" lead="What a bank, an agent or a platform took." />
      <div className="sheet-form">
        <LedgerForm ledger="fee" {...await ledgerPlaces()} />
      </div>
    </div>
  );
}
