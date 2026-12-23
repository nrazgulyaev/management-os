"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { siteText } from "@/features/booking-site/i18n";
import type { SiteLang } from "@/features/booking-site/pure";

/**
 * Direct-booking checkout form. NO payment fields: it posts contact + stay
 * details to /api/v1/holds/<token>/submit, then the next page takes over.
 */
export function CheckoutForm({
  lang = "en",
  online = false,
  brandName = "Arconique",
  token,
  holdCode,
  defaultGuestCount,
}: {
  lang?: SiteLang;
  /** The company takes payment online: the next step is paying. */
  online?: boolean;
  brandName?: string;
  token: string;
  holdCode: string;
  defaultGuestCount: number;
}) {
  const t = siteText(lang).details;
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const fd = new FormData(e.currentTarget);
    try {
      const body = Object.fromEntries(
        [...fd].filter(([, v]) => v !== "").map(([k, v]) => [k, k === "guestCount" ? Number(v) : k === "marketingConsent" || k === "termsAccepted" ? true : v]),
      );
      const res = await fetch(`/api/v1/holds/${token}/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok: boolean; reason?: string };
      if (res.ok && json.ok) {
        router.push(`/book/hold/${token}/submitted?lang=${lang}`);
        return;
      }
      setError(t.errors[json.reason ?? ""] ?? t.errors.other);
    } catch {
      setError(t.errors.network);
    }
    setSubmitting(false);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <input type="hidden" name="holdCode" value={holdCode} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input name="guestFirstName" label={t.firstName} required autoComplete="given-name" />
        <Input name="guestLastName" label={t.lastName} autoComplete="family-name" />
        <Input name="guestEmail" type="email" label={t.email} required autoComplete="email" />
        <Input name="guestPhone" type="tel" label={t.phone} autoComplete="tel" />
        <Input name="guestCountry" label={t.country} autoComplete="country-name" />
        <Input name="guestCount" type="number" label={t.guests} required defaultValue={String(defaultGuestCount)} />
        <Input name="arrivalTime" label={t.arrival} />
        <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
          {t.purpose}
          <select name="purposeOfStay" defaultValue="" className="select w-full">
            {Object.entries(t.purposes).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs text-ink-tertiary">
        {t.requests}
        <textarea name="specialRequests" rows={3} className="textarea w-full" />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="marketingConsent" value="true" className="mt-1" />
        {t.marketing(brandName)}
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="termsAccepted" value="true" required className="mt-1" />
        {online ? t.termsPay : t.termsAsk}
      </label>
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
      <button type="submit" disabled={submitting} className="btn btn-accent btn-lg justify-center">
        {submitting ? t.sending : online ? t.submitPay : t.submitAsk}
      </button>
    </form>
  );
}

function Input(props: { name: string; label: string; type?: string; defaultValue?: string; required?: boolean; autoComplete?: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-ink-tertiary">
      {props.label}
      <input
        name={props.name}
        type={props.type ?? "text"}
        defaultValue={props.defaultValue}
        required={props.required}
        autoComplete={props.autoComplete}
        className="input w-full min-w-0"
      />
    </label>
  );
}
