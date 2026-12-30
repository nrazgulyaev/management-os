import { WorkHead } from "@/components/dashboard/work-page";
import { LedgerForm } from "@/components/finance/ledger-form";
import { ledgerPlaces } from "@/components/finance/ledger-places";

export const metadata = { title: "New tax" };
export const dynamic = "force-dynamic";

export default async function NewTaxPage() {
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/taxes", label: "Taxes" }} title="New tax" lead="A one-off tax of a villa or a complex." />
      <div className="sheet-form">
        <LedgerForm ledger="tax" {...await ledgerPlaces()} />
      </div>
    </div>
  );
}
