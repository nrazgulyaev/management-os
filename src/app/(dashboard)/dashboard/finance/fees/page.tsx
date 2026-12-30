import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import { LedgerAddButton } from "@/components/finance/ledger-form";
import { LedgerMonth, type LedgerSearch } from "@/components/finance/ledger-month";
import { ledgerPlaces } from "@/components/finance/ledger-places";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { feeKind } from "@/features/finance/ledger-words";
import { listFeeLines } from "@/features/finance/services";
import { getStatementSettings } from "@/features/finance/statement-settings";

export const metadata = { title: "Fees" };
export const dynamic = "force-dynamic";

export default async function FeesPage({ searchParams }: { searchParams: Promise<LedgerSearch> }) {
  const [search, rows, places, settings, me] = await Promise.all([searchParams, listFeeLines(), ledgerPlaces(), getStatementSettings(), getCurrentUserContext()]);
  const canWrite = hasPermission(me, "finance.write");
  const add = canWrite && <LedgerAddButton ledger="fee" {...places} />;
  const fromBookings = settings.revenueSource === "bookings";
  const complexes = new Map(places.projects.map((p) => [p.id, p.label]));
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Fees"
        lead={
          !fromBookings && settings.includeFees ? (
            "What platforms, banks and agents take. Every line of a villa goes into the statement of its owner."
          ) : (
            <>
              What banks, agents and platforms take beside the bookings. {settings.includeFees ? "Owner statements take the commission of each booking instead, so nothing here changes them." : "Fees are left out of owner statements."}{" "}
              <Link href="/dashboard/finance/statement-settings">Change this</Link>
            </>
          )
        }
        actions={add}
      />
      <LedgerMonth
        path="/dashboard/finance/fees"
        search={search}
        today={places.today}
        rows={rows.flatMap((r) => (r.feeDate ? [{ id: r.id, date: r.feeDate, kind: r.feeType, villaId: r.villaId, place: r.villaCode ?? complexes.get(r.projectId ?? "") ?? "No place", description: r.description, amountMinor: r.amountMinor, currency: r.currency }] : []))}
        words={{ total: "Fees", list: "All fees", kinds: "Who took it", none: "No fees", chart: "Fees by month" }}
        kindName={feeKind}
        voidKind={canWrite ? "fee" : undefined}
        empty={{ title: "No fees yet", text: "Bank and card fees, an agent's commission or a currency exchange: add them here and see what they cost you each month.", action: add }}
      />
    </div>
  );
}
