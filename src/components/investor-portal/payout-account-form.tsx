"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  cancelPayoutAccountRequestAction,
  submitPayoutAccountRequestAction,
} from "@/lib/investor-portal/bank-actions";
import { errorText } from "@/lib/errors/user-error-pure";

const inputCls =
  "w-full rounded-[8px] border border-line-strong bg-canvas px-3 py-2 text-sm text-ink focus:border-amber focus:outline-none";

export function PayoutAccountForm({ pendingRequestId }: { pendingRequestId: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await submitPayoutAccountRequestAction({
        holderName: String(f.get("holderName") ?? ""),
        bankName: String(f.get("bankName") ?? ""),
        accountNumber: String(f.get("accountNumber") ?? ""),
        swiftCode: String(f.get("swiftCode") ?? ""),
        currency: String(f.get("currency") ?? ""),
        country: String(f.get("country") ?? ""),
      });
      if (!res.ok) setError(res.error);
      else {
        setDone(true);
        router.refresh();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (pendingRequestId) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="text-ink-3">A request is awaiting approval.</span>
        <button
          type="button"
          disabled={busy}
          className="btn btn-sm"
          onClick={async () => {
            setBusy(true);
            const res = await cancelPayoutAccountRequestAction(pendingRequestId);
            setBusy(false);
            if (!res.ok) setError(res.error);
            else router.refresh();
          }}
        >
          Cancel request
        </button>
        {error && <span className="text-danger">{error}</span>}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <input name="holderName" required placeholder="Account holder name" className={inputCls} autoComplete="off" />
      <input name="bankName" required placeholder="Bank name" className={inputCls} autoComplete="off" />
      <input name="accountNumber" required placeholder="Account number / IBAN" className={inputCls} autoComplete="off" />
      <input name="swiftCode" placeholder="SWIFT / BIC" className={inputCls} autoComplete="off" />
      <input name="currency" required maxLength={3} placeholder="Currency (USD)" className={inputCls} />
      <input name="country" required maxLength={2} placeholder="Country (ID)" className={inputCls} />
      <div className="md:col-span-2 flex items-center gap-3">
        <button type="submit" disabled={busy} className="btn btn-amber btn-sm">
          {busy ? "Submitting…" : "Submit for approval"}
        </button>
        {done && <span className="text-sm text-success">Submitted. We will review it.</span>}
        {error && <span className="text-sm text-danger">{error}</span>}
      </div>
    </form>
  );
}
