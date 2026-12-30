"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatMoneyMinor, parseMoneyToMinor } from "@/lib/money";
import { billsAdvice, withdrawalRefusal } from "@/features/owner-balance/balance-pure";
import { cancelWithdrawalAction, requestWithdrawalAction } from "@/features/owner-balance/owner-actions";

export interface WithdrawOption {
  currency: string;
  /** Minor units as text: what can be withdrawn now. */
  free: string;
  /** The usual bills of a month; null while unknown. */
  bills: string | null;
}

/** Whole units with thousands separators, the way the field shows an amount. */
const asInput = (minor: bigint) => {
  const cents = minor % 100n;
  return (minor / 100n).toLocaleString("en-US") + (cents ? `.${String(cents).padStart(2, "0")}` : "");
};

function readAmount(text: string): bigint | null {
  if (!text.trim()) return null;
  try {
    // "12,000,000" and "12.000.000" are both twelve million.
    const plain = /^\d{1,3}(\.\d{3}){2,}$/.test(text.trim()) ? text.replace(/\./g, "") : text;
    return parseMoneyToMinor(plain.replace(/,(?=\d{3}(\D|$))/g, ""));
  } catch {
    return null;
  }
}

export function WithdrawPanel({ options, payoutAccount, readOnly }: { options: WithdrawOption[]; payoutAccount: string | null; readOnly: boolean }) {
  const router = useRouter();
  const [currency, setCurrency] = React.useState(options[0]?.currency ?? "IDR");
  const [text, setText] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();

  const option = options.find((o) => o.currency === currency) ?? options[0];
  if (!option) return null;
  const free = BigInt(option.free);
  const bills = option.bills === null ? null : BigInt(option.bills);
  const amount = readAmount(text);
  const refusal = text.trim() === "" ? null : amount === null ? "Enter an amount such as 5,000,000." : withdrawalRefusal(amount, free, option.currency);
  const advice = amount !== null && !refusal ? billsAdvice(amount, free, bills) : null;
  const money = (m: bigint) => formatMoneyMinor(m, option.currency);
  const about = (m: bigint) => formatMoneyMinor(m, option.currency, { compact: true });
  const share = amount !== null && !refusal && free > 0n ? Number((amount * 1000n) / free) / 10 : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (amount === null || refusal) return;
    setError(null);
    start(async () => {
      const fd = new FormData();
      fd.set("amountMinor", amount.toString());
      fd.set("currency", option.currency);
      fd.set("note", note);
      const res = await requestWithdrawalAction(null, fd);
      if (!res.ok) return setError(res.error ?? "The request was not sent.");
      setDone(money(amount));
      setText("");
      setNote("");
      router.refresh();
    });
  };

  return (
    <form className="wd" onSubmit={submit}>
      <h2>Withdraw</h2>
      {options.length > 1 && (
        <select aria-label="Currency" className="desk-pick" value={option.currency} onChange={(e) => { setCurrency(e.target.value); setText(""); }}>
          {options.map((o) => <option key={o.currency}>{o.currency}</option>)}
        </select>
      )}
      <label className="amount">
        <span>{option.currency}</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          aria-label="Amount to withdraw"
          aria-invalid={refusal ? true : undefined}
          aria-describedby="wd-say"
          value={text}
          onChange={(e) => { setText(e.target.value); setDone(null); setError(null); }}
          onBlur={() => amount !== null && setText(asInput(amount))}
        />
      </label>
      <div className="quick">
        {bills !== null && free > bills && (
          <button type="button" onClick={() => { setText(asInput(free - bills)); setDone(null); }}>Leave enough for bills</button>
        )}
        <button type="button" onClick={() => { setText(asInput(free)); setDone(null); }}>All {money(free)}</button>
      </div>
      <div className="track" aria-hidden>
        <i style={{ width: `${share}%` }} />
        {bills !== null && free > 0n && <u style={{ width: `${Math.min(100, Number((bills * 1000n) / free) / 10)}%` }} />}
      </div>
      <div id="wd-say" aria-live="polite">
        {refusal ? (
          <p className="say" data-tone="danger">{refusal}</p>
        ) : advice ? (
          <p className="say" data-tone="warn">
            {advice.shortMinor === null
              ? "Nothing will be left for next month's bills: electricity, water and internet. You may need to top up the balance."
              : advice.leftMinor === 0n
                ? `Nothing will be left for next month's bills. They are usually about ${about(bills!)}, and you may need to top up the balance.`
                : `${money(advice.leftMinor)} will be left. Next month's bills are usually about ${about(bills!)}, so ${money(advice.shortMinor)} may be missing.`}
          </p>
        ) : done ? (
          <p className="say" data-tone="ok">Your request for {done} is sent. You will see here when it is approved and paid.</p>
        ) : (
          <p className="say">
            {amount !== null ? `${money(free - amount)} will stay on the balance.` : bills !== null ? `The striped part is next month's bills, about ${about(bills)}.` : "You choose how much to leave on the balance."}
          </p>
        )}
      </div>
      <label className="note">
        <span>Message to the team, if needed</span>
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && <p role="alert" className="say" data-tone="danger">{error}</p>}
      {payoutAccount ? (
        <div className="send">
          <button type="submit" className="btn btn-primary" disabled={readOnly || pending || amount === null || !!refusal}>
            {pending ? "Sending…" : advice ? "Withdraw anyway" : "Ask to withdraw"}
          </button>
          <small>To {payoutAccount}. <Link href="/owner/preferences/payout">Change</Link></small>
        </div>
      ) : (
        <div className="send">
          <Link className="btn btn-primary" href="/owner/preferences/payout">Add a payout account</Link>
          <small>We need to know where to send the money.</small>
        </div>
      )}
      {readOnly && <small>You are viewing as this owner, so requests are off.</small>}
    </form>
  );
}

export function CancelWithdrawal({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await cancelWithdrawalAction(id);
            if (!res.ok) setError(res.error ?? "It was not cancelled.");
            router.refresh();
          })
        }
      >
        {pending ? "Cancelling…" : "Cancel request"}
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
