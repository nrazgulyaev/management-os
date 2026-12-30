"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { requestPayoutEditCodeAction, updatePayoutMethodAction } from "@/features/owner-portal/payout-edit-actions";
import { PAYOUT_METHOD_TYPE_OPTIONS, type PayoutEditView } from "@/features/owner-portal/payout-edit-types";

/** The payout account: the details first, then a code from the owner's email. */
export function OwnerPayoutEditForm({ current, disabled }: { current: PayoutEditView; disabled?: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState({
    methodType: current.methodType as string,
    currency: current.currency,
    bankName: current.bankName,
    accountLabel: current.accountLabel,
    accountNumber: "",
  });
  const [code, setCode] = React.useState("");
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [pending, start] = React.useTransition();
  const codeRef = React.useRef<HTMLInputElement>(null);
  const put = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setV((x) => ({ ...x, [k]: e.target.value }));
    setSaved(false);
  };

  React.useEffect(() => {
    if (sentTo) codeRef.current?.focus();
  }, [sentTo]);

  const askCode = () => {
    setError(null);
    start(async () => {
      const res = await requestPayoutEditCodeAction();
      if (!res.ok) return setError(res.error);
      setCode("");
      setSentTo(res.sentTo);
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sentTo) return askCode();
    setError(null);
    start(async () => {
      const fd = new FormData();
      for (const [k, x] of Object.entries(v)) fd.set(k, x);
      fd.set("code", code);
      const res = await updatePayoutMethodAction(fd);
      if (!res.ok) return setError(res.error ?? "The account was not saved.");
      setSentTo(null);
      setCode("");
      setV((x) => ({ ...x, accountNumber: "" }));
      setSaved(true);
      router.refresh();
    });
  };

  const field = (k: keyof typeof v, label: string, more: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="note">
      <span>{label}</span>
      <input value={v[k]} onChange={put(k)} disabled={disabled} autoComplete="off" {...more} />
    </label>
  );

  return (
    <form className="wd pay-acc" onSubmit={submit}>
      <h2>{current.hasMethod ? "Change the account" : "Add an account"}</h2>
      <fieldset className="kinds" disabled={disabled}>
        <legend>Where is it?</legend>
        {PAYOUT_METHOD_TYPE_OPTIONS.map((o) => (
          <label key={o.value}>
            <input type="radio" name="methodType" value={o.value} checked={v.methodType === o.value} onChange={put("methodType")} />
            <span>{o.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="pair">
        {field("bankName", "Bank", { maxLength: 120, placeholder: "BCA, HSBC, Wise" })}
        {field("currency", "Currency", { maxLength: 3, required: true, pattern: "[A-Za-z]{3}", title: "Three letters, such as USD" })}
      </div>
      {field("accountLabel", "Name on the account", { minLength: 2, maxLength: 120, required: true })}
      {field("accountNumber", "Account number", { minLength: 4, maxLength: 40, required: true })}
      <small>We keep only the last four digits here.</small>

      {sentTo && (
        <div className="code">
          <label>
            <span>Code from the email</span>
            <input
              ref={codeRef}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              required
              pattern="\d{6}"
              title="Six digits"
            />
          </label>
          <p className="say">
            We sent it to {sentTo}. It works for 10 minutes.{" "}
            <button type="button" onClick={askCode} disabled={pending}>Send a new code</button>
          </p>
        </div>
      )}
      <div aria-live="polite">
        {error && <p className="say" data-tone="danger">{error}</p>}
        {saved && (
          <p className="say" data-tone="ok">
            The account is saved. Your withdrawals will go there. <Link href="/owner/balance">Open balance</Link>
          </p>
        )}
      </div>
      <div className="send">
        <button type="submit" className="btn btn-primary" disabled={disabled || pending || (!!sentTo && code.length < 6)}>
          {pending ? (sentTo ? "Checking…" : "Sending…") : sentTo ? "Save the account" : "Email me a code"}
        </button>
        {!sentTo && <small>The code goes to the email you sign in with.</small>}
      </div>
      {disabled && <small>You are viewing as this owner, so changes are off.</small>}
    </form>
  );
}
