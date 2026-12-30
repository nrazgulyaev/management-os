import Link from "next/link";
import { FigureStrip, WorkCard, WorkEmpty, WorkHead, WorkLinks } from "@/components/dashboard/work-page";
import { QueryWarningCard } from "@/components/system/query-warning-card";
import { AccountRows, accountTrouble } from "@/components/utilities/account-rows";
import { BillRows } from "@/components/utilities/bill-rows";
import { VillaTable } from "@/components/utilities/villa-table";
import { getCurrentUserContext, hasPermission } from "@/features/auth/permissions";
import { sumsSaid } from "@/features/guest-services/service-words";
import { safeList } from "@/features/system/db-health";
import { loadUtilities, sums, usual, type AccountNow } from "@/features/utilities/overview";
import { billSaid, isOpenBill } from "@/features/utilities/words";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Utilities" };
export const dynamic = "force-dynamic";

export default async function UtilitiesHub() {
  const result = await safeList("utility_accounts", async () => [await loadUtilities(6)]);
  const { accounts, photos, today } = result.value[0] ?? { accounts: [] as AccountNow[], photos: {}, today: baliDate() };
  const me = await getCurrentUserContext();
  const bills = accounts
    .flatMap((a) => a.bills.filter(isOpenBill).map((b) => ({ ...b, utilityType: a.utilityType, place: a.place, shared: !a.villaId, paidAt: null, notes: null, inExpenses: false })))
    .sort((x, y) => x.dueDate.localeCompare(y.dueDate));
  const late = bills.filter((b) => billSaid(b, today).label === "Late").length;
  const troubled = accounts.filter((a) => accountTrouble(a)).sort((x, y) => accountTrouble(x)!.rank - accountTrouble(y)!.rank);
  const low = accounts.filter((a) => a.balance !== "ok").length;
  const jumped = accounts.filter((a) => a.jump).length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/operations", label: "Operations" }}
        title="Utilities"
        lead="Power, water, gas and internet of every villa: what to pay, what runs low, what costs more than usual."
        actions={
          <Link href="/dashboard/utilities/month" className="btn btn-secondary">
            Read the meters
          </Link>
        }
      />
      <QueryWarningCard result={result} tableName="utility_accounts" />
      {accounts.length === 0 ? (
        <WorkEmpty
          photo="villa-courtyard"
          title="No accounts yet"
          actions={
            <Link href="/dashboard/utilities/accounts/new" className="btn btn-primary">
              Add the first account
            </Link>
          }
        >
          Add the electricity, water and internet of each villa. Then you see here what to pay and which meter runs low.
        </WorkEmpty>
      ) : (
        <>
          <FigureStrip
            lead={{ label: "Bills to pay", value: bills.length, sub: bills.length === 0 ? "Everything is paid" : `${sumsSaid(sums(bills))}${late > 0 ? `, ${late} late` : ""}` }}
            rest={[
              { label: "Usual month", value: sumsSaid(usual(accounts)), sub: accounts.length === 1 ? "1 account" : `${accounts.length} accounts` },
              { label: "Run low", value: low, sub: low === 0 ? "Prepaid meters are full" : "Top them up", tone: low > 0 ? "danger" : undefined },
              { label: "Used much more", value: jumped, sub: jumped === 0 ? "No sudden jumps" : "Than the month before", tone: jumped > 0 ? "warn" : undefined },
            ]}
          />
          {troubled.length > 0 && (
            <WorkCard title="Look at these" count={troubled.length}>
              <AccountRows accounts={troubled} photos={photos} trouble />
            </WorkCard>
          )}
          {bills.length > 0 && (
            <WorkCard title="To pay" count={bills.length} aside={<Link href="/dashboard/utilities/payments">All bills</Link>}>
              <BillRows bills={bills} today={today} canPay={hasPermission(me, "utilities.pay")} canWrite={hasPermission(me, "utilities.write")} />
            </WorkCard>
          )}
          <WorkCard title="Villa by villa" note="The usual cost of a month." aside={<Link href="/dashboard/utilities/accounts">All accounts</Link>}>
            <VillaTable accounts={accounts} photos={photos} />
          </WorkCard>
        </>
      )}
      <WorkLinks
        label="More"
        links={[
          { href: "/dashboard/utilities/by-type", label: "Costs by kind" },
          { href: "/dashboard/utilities/villas", label: "Costs by villa" },
          { href: "/dashboard/utilities/readings", label: "All readings" },
          { href: "/dashboard/utilities/risks", label: "Warnings" },
        ]}
      />
    </div>
  );
}
