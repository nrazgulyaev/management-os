"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { leaveFor } from "./framed";
import { payStayAction } from "@/features/booking-site/guest-actions";
import { siteText } from "@/features/booking-site/i18n";
import type { SiteLang } from "@/features/booking-site/pure";

/** Opens the payment page. The same button sits in the page and in the phone's bottom bar. */
export function PayButton({ token, lang, label }: { token: string; lang: SiteLang; label: string }) {
  const t = siteText(lang).pay;
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function pay() {
    setBusy(true);
    setError(null);
    const res = await payStayAction({ token, lang }).catch(() => null);
    if (res?.ok) {
      leaveFor(res.checkoutUrl);
      return;
    }
    setError(res ? (t.errors[res.error] ?? res.error) : siteText(lang).details.errors.network);
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="flex w-full flex-col gap-2">
      <button type="button" className="btn btn-accent btn-lg w-full justify-center" disabled={busy} onClick={pay}>
        {busy ? t.opening : label}
      </button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Asks the server again while the money is on its way. It never decides anything itself. */
export function WaitingForPayment({ lang }: { lang: SiteLang }) {
  const t = siteText(lang).pay.waiting;
  const router = useRouter();
  const [tries, setTries] = React.useState(0);
  // Every 5 seconds for 3 minutes, then the guest comes back on their own.
  const done = tries >= 36;
  React.useEffect(() => {
    if (done) return;
    const id = window.setTimeout(() => {
      router.refresh();
      setTries((n) => n + 1);
    }, 5000);
    return () => window.clearTimeout(id);
  }, [tries, done, router]);
  return (
    <p role="status" className="text-sm text-ink-secondary">
      {done ? t.slow : t.checking}
    </p>
  );
}
