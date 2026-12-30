import Link from "next/link";
import { notFound } from "next/navigation";
import { FigureStrip, WorkCard, WorkHead } from "@/components/dashboard/work-page";
import { BalanceBar, BalanceHistory } from "@/components/finance/balance-parts";
import { RecordBalanceButton } from "@/components/finance/record-balance-button";
import { getOwnerMoney } from "@/features/owner-balance/queries";
import { availableMinor, topUpMinor } from "@/features/owner-balance/balance-pure";
import { requirePermission } from "@/features/auth/permissions";
import { formatMoneyMinor } from "@/lib/money";
import { notFoundUnlessUuid } from "@/lib/route-params";
import { baliDate } from "@/lib/stay-dates";

export const metadata = { title: "Owner balance" };
export const dynamic = "force-dynamic";

export default async function OwnerBalancePage({ params }: { params: Promise<{ ownerId: string }> }) {
  await requirePermission("finance.read");
  const { ownerId } = await params;
  notFoundUnlessUuid(ownerId);
  const money = await getOwnerMoney(ownerId);
  if (!money) notFound();
  const open = money.withdrawals.filter((w) => w.status !== "cancelled").length;

  return (
    <div className="work">
      <WorkHead
        crumb={{ href: "/dashboard/finance/balances", label: "Owner balances" }}
        title={money.ownerName}
        lead="The owner sees the same balance and the same history in the cabinet."
        actions={
          <>
            <Link href={`/dashboard/owners/${ownerId}`} className="btn btn-secondary btn-sm">Owner&rsquo;s page</Link>
            <RecordBalanceButton
              owners={[{ id: ownerId, label: money.ownerName }]}
              ownerId={ownerId}
              currency={money.balances[0]?.currency}
              today={baliDate()}
            />
          </>
        }
      />
      {money.balances.map((b) => {
        const bills = money.bills.find((x) => x.currency === b.currency);
        const owes = topUpMinor(b.balanceMinor);
        return (
          <FigureStrip
            key={b.currency}
            lead={{
              label: owes > 0n ? "The owner owes" : "Balance",
              value: formatMoneyMinor(owes > 0n ? owes : b.balanceMinor, b.currency, { compact: true }).replace(/^IDR\s/, ""),
              sub: formatMoneyMinor(b.balanceMinor, b.currency),
            }}
            rest={[
              { label: "Can be withdrawn", value: formatMoneyMinor(availableMinor(b), b.currency, { compact: true }), sub: open > 0 ? `${open} ${open === 1 ? "payout is" : "payouts are"} on the way` : "no payouts on the way" },
              {
                label: "Bills in a month",
                value: bills ? formatMoneyMinor(bills.billsMinor, b.currency, { compact: true }) : "Not known yet",
                sub: bills ? `utilities, average of ${bills.months} ${bills.months === 1 ? "month" : "months"}` : "no utilities in sent statements",
              },
            ]}
          />
        );
      })}
      {money.balances.filter((b) => b.balanceMinor > 0n && (b.reservedMinor > 0n || b.heldMinor > 0n)).map((b) => (
        <WorkCard key={b.currency} title="Where the balance is" aside={<Link href="/dashboard/finance/payouts">Payouts</Link>}>
          <BalanceBar balance={b} billsMinor={money.bills.find((x) => x.currency === b.currency)?.billsMinor} />
        </WorkCard>
      ))}
      <WorkCard title="History" count={money.entries.length}>
        {money.entries.length === 0 ? (
          <p className="empty-note">Nothing yet. The next sent statement starts the balance. If you owed the owner money before, record it as an opening balance.</p>
        ) : (
          <BalanceHistory entries={money.entries} statementHref="/dashboard/finance/statements" />
        )}
      </WorkCard>
    </div>
  );
}
