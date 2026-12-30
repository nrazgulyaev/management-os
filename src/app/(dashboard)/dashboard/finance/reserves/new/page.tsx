import { WorkHead } from "@/components/dashboard/work-page";
import { LedgerForm } from "@/components/finance/ledger-form";
import { ledgerPlaces } from "@/components/finance/ledger-places";
import { listOwners } from "@/features/owners/services";

export const metadata = { title: "New reserve record" };
export const dynamic = "force-dynamic";

export default async function NewReservePage() {
  const [places, owners] = await Promise.all([ledgerPlaces(), listOwners()]);
  return (
    <div className="work">
      <WorkHead crumb={{ href: "/dashboard/finance/reserves", label: "Reserves" }} title="New reserve record" lead="Money put aside for a villa or a complex, or taken out of it." />
      <div className="sheet-form">
        <LedgerForm ledger="reserve" {...places} owners={owners.map((o) => ({ id: o.id, label: o.displayName }))} />
      </div>
    </div>
  );
}
