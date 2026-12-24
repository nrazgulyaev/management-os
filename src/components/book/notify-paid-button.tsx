"use client";

import { useState } from "react";
import { siteText } from "@/features/booking-site/i18n";
import type { SiteLang } from "@/features/booking-site/pure";

export function NotifyPaidButton({ token, lang = "en" }: { token: string; lang?: SiteLang }) {
  const t = siteText(lang).manual;
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  async function onClick() {
    setSubmitting(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/v1/holds/${token}/deposit/notify-paid`, {
        method: "POST",
      });
      const json = (await res.json()) as { ok?: boolean };
      if (res.ok && json.ok) setDone(true);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  }
  if (done) return <p className="text-sm text-success">{t.notified}</p>;
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={onClick} disabled={submitting} className="btn btn-accent btn-lg justify-center">
        {submitting ? t.notifying : t.notify}
      </button>
      {failed && (
        <span role="alert" className="text-sm text-danger">
          {t.notifyFailed}
        </span>
      )}
    </div>
  );
}
