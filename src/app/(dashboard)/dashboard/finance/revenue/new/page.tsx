import { WorkHead } from "@/components/dashboard/work-page";
import { LedgerForm } from "@/components/finance/ledger-form";
import { ledgerPlaces } from "@/components/finance/ledger-places";

export const metadata = { title: "New income" };
export const dynamic = "force-dynamic";

export default async function NewIncomePage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/revenue", label: "Other income" }} title="New income" lead="Income beside the bookings. A closed month cannot be changed." />
      <div className="sheet-form">
        <LedgerForm ledger="income" {...await ledgerPlaces()} />
      </div>
    </div>
  );
}
