import Link from "next/link";
import { WorkHead } from "@/components/dashboard/work-page";
import { LedgerAddButton } from "@/components/finance/ledger-form";
import { LedgerMonth, type LedgerSearch } from "@/components/finance/ledger-month";
import { ledgerPlaces } from "@/components/finance/ledger-places";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { INCOME_KINDS, incomeKind } from "@/features/finance/ledger-words";
import { listRevenueLines } from "@/features/finance/services";
import { getStatementSettings } from "@/features/finance/statement-settings";

export const metadata = { title: "Other income" };
export const dynamic = "force-dynamic";

export default async function RevenuePage({ searchParams }: { searchParams: Promise<LedgerSearch> }) {
  const [search, rows, places, settings, me] = await Promise.all([searchParams, listRevenueLines(), ledgerPlaces(), getStatementSettings(), getCurrentUserContext()]);
  const canWrite = hasPermission(me, "finance.write");
  const add = canWrite && <LedgerAddButton ledger="income" {...places} />;
  const fromBookings = settings.revenueSource === "bookings";
  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance", label: "Finance" }}
        title="Other income"
        lead={
          fromBookings ? (
            <>
              Guest services, late check-outs and other income, record by record. Owner statements count bookings only, so nothing here changes them. <Link href="/dashboard/finance/statement-settings">Change this</Link>
            </>
          ) : (
            "Every line of a villa goes into the statement of its owner for that month."
          )
        }
        actions={add}
      />
      <LedgerMonth
        path="/dashboard/finance/revenue"
        search={search}
        today={places.today}
        rows={rows.flatMap((r) => (r.serviceDate ? [{ id: r.id, date: r.serviceDate, kind: r.revenueType, villaId: r.villaId, place: r.villaCode ?? r.projectName ?? "No place", description: r.description, amountMinor: r.amountMinor, currency: r.currency }] : []))}
        words={{ total: "Income", list: "All income", kinds: "What it came from", none: "No other income", chart: "Income by month" }}
        kindName={incomeKind}
        voidKind={canWrite ? "revenue" : undefined}
        empty={{ title: "No other income yet", text: `Finished guest services come here by themselves. ${INCOME_KINDS.late_checkout}, damage paid by a guest and the like you add by hand.`, action: add }}
      />
    </div>
  );
}
