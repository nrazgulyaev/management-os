import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOwnerContext } from "@/features/owner-portal/owner-context";
import { listMyVillas } from "@/features/owner-portal/owner-portal-queries";
import { getVillaHeroUrls } from "@/features/owner-portal/get-owner-insights";
import { getMyMoney, type TopUpDetails, type WithdrawalView } from "@/features/owner-balance/queries";
import { availableMinor, topUpMinor, type OwnerBalance } from "@/features/owner-balance/balance-pure";
import { BalanceBar, BalanceHistory } from "@/components/finance/balance-parts";
import { CancelWithdrawal, WithdrawPanel } from "@/components/owner-portal/withdraw-panel";
import { formatMoneyMinor } from "@/lib/money";
import { stayDay } from "@/lib/stay-dates";

export const metadata = { title: "Balance" };
export const dynamic = "force-dynamic";

const STEPS = ["Asked", "Approved", "Paid"];

function Withdrawal({ w }: { w: WithdrawalView }) {
  const at = w.status === "pending" ? 0 : 1;
  const words =
    w.status === "cancelled"
      ? "Declined"
      : w.status === "failed"
        ? "The bank returned the transfer. Your manager is checking the account."
        : w.status === "approved"
          ? w.scheduledFor ? `Approved, to be paid on ${stayDay(w.scheduledFor)}` : "Approved, will be paid soon"
          : "Waiting for approval";
  return (
    <li data-status={w.status}>
      <div className="top">
        <strong>{formatMoneyMinor(w.amountMinor, w.currency)}</strong>
        {w.askedOn && <span>{stayDay(w.askedOn)}</span>}
      </div>
      {w.status !== "cancelled" && (
        <ol aria-hidden>{STEPS.map((s, i) => <li key={s} data-on={i <= at ? "" : undefined}>{s}</li>)}</ol>
      )}
      <p>{words}{w.declineReason && w.status === "cancelled" ? `: ${w.declineReason}` : ""}</p>
      {w.canCancel && <div className="acts"><CancelWithdrawal id={w.id} /></div>}
    </li>
  );
}

function TopUp({ below, details }: { below: OwnerBalance[]; details: TopUpDetails | null }) {
  const sum = below.map((b) => formatMoneyMinor(topUpMinor(b.balanceMinor), b.currency)).join(" and ");
  const facts = details
    ? ([["Bank", details.bankName], ["Name", details.accountName ?? details.legalName], ["Account", details.accountNumber], ["SWIFT", details.swift]] as const).filter(([, v]) => v)
    : [];
  return (
    <section className="topup">
      <h2>Please top up {sum}</h2>
      <p>The villa&rsquo;s bills were higher than its income, so your balance is below zero. Top it up so that electricity, water and staff are paid on time.</p>
      {facts.length > 0 ? (
        <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      ) : null}
      <p>
        {facts.length > 0 ? "The balance changes once the transfer arrives. " : ""}
        <Link href="/owner/inbox/new">{facts.length > 0 ? "Write to your manager" : "Ask your manager how to pay"}</Link>
      </p>
    </section>
  );
}

export default async function OwnerBalancePage() {
  const owner = await getCurrentOwnerContext();
  if (!owner) redirect("/dashboard");
  const [money, villas] = await Promise.all([getMyMoney(owner.ownerId), listMyVillas(owner.ownerId).catch(() => [])]);
  const photos = await getVillaHeroUrls(villas.map((v) => v.villaId)).catch((): Record<string, string> => ({}));
  const photo = Object.values(photos)[0] ?? "/os/bands/villa-pool.webp";
  const balances = money?.balances ?? [];
  const below = balances.filter((b) => b.balanceMinor < 0n);
  const free = balances.filter((b) => availableMinor(b) > 0n);
  const billsOf = (currency: string) => money?.bills.find((b) => b.currency === currency)?.billsMinor ?? null;
  const short = balances.filter((b) => b.balanceMinor >= 0n && (billsOf(b.currency) ?? 0n) > availableMinor(b));

  return (
    <div className="bal">
      <div className="bal-top" data-single={free.length === 0 && below.length === 0 ? "" : undefined}>
        <section className="bal-hero" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }}>
          <h1>Your balance</h1>
          <div className="glass">
            {balances.length === 0 && <strong>{formatMoneyMinor(0n, "IDR")}</strong>}
            {balances.map((b) => <strong key={b.currency}>{formatMoneyMinor(b.balanceMinor, b.currency)}</strong>)}
            <p>
              {balances.length === 0
                ? "The net of your next statement will appear here."
                : below.length > 0
                  ? "Below zero: a top-up is needed."
                  : short.length > 0
                    ? `This may not cover next month's bills, usually about ${formatMoneyMinor(billsOf(short[0].currency)!, short[0].currency, { compact: true })}.`
                    : "Each statement adds to it. You decide when to withdraw."}
            </p>
          </div>
        </section>
        {below.length > 0 ? (
          <TopUp below={below} details={money?.topUp ?? null} />
        ) : free.length > 0 ? (
          <WithdrawPanel
            options={free.map((b) => ({ currency: b.currency, free: availableMinor(b).toString(), bills: billsOf(b.currency)?.toString() ?? null }))}
            payoutAccount={money?.payoutAccount ?? null}
            readOnly={owner.isImpersonating}
          />
        ) : null}
      </div>
      {money && money.withdrawals.length > 0 && (
        <section className="soft-card">
          <div className="soft-head"><div><h2>Withdrawals</h2></div></div>
          <ul className="wd-list">{money.withdrawals.map((w) => <Withdrawal key={w.id} w={w} />)}</ul>
          {balances.filter((b) => b.balanceMinor > 0n).map((b) => <BalanceBar key={b.currency} balance={b} billsMinor={billsOf(b.currency)} />)}
        </section>
      )}
      <section className="soft-card">
        <div className="soft-head">
          <div><h2>History</h2></div>
          <Link href="/owner/statements">All statements</Link>
        </div>
        {money && money.entries.length > 0 ? (
          <BalanceHistory entries={money.entries} statementHref="/owner/statements" />
        ) : (
          <p className="soft-none">Statements, withdrawals and top-ups will be listed here, each with the balance it left.</p>
        )}
      </section>
    </div>
  );
}
