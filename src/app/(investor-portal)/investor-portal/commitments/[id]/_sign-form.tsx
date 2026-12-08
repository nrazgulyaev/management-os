"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { signInvestorCommitmentAction } from "@/lib/investor-portal/kyc-actions";

export function SignCommitmentForm({
  commitmentId,
  consentText,
  summary,
}: {
  commitmentId: string;
  consentText: string;
  summary: Array<{ label: string; value: string }>;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSign() {
    setError(null);
    setBusy(true);
    const res = await signInvestorCommitmentAction({ commitmentId, typedName: name, consent });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm lg:grid-cols-3">
        {summary.map((s) => (
          <div key={s.label}>
            <dt className="text-[11px] uppercase tracking-wide text-ink-3">{s.label}</dt>
            <dd className="text-ink-2">{s.value}</dd>
          </div>
        ))}
      </dl>
      <label className="flex items-start gap-2 text-xs text-ink-2">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5"
        />
        <span>{consentText}</span>
      </label>
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Type your full legal name"
        maxLength={160}
        className="w-full max-w-sm rounded-sm border border-line-soft bg-surface px-3 py-2 text-sm"
      />
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      <div>
        <button
          type="button"
          disabled={busy || !consent || name.trim().length < 2}
          onClick={() => void onSign()}
          className="rounded-sm bg-carbon px-4 py-2 text-sm text-ink-inverse disabled:opacity-50"
        >
          {busy ? "Signing…" : "Sign with typed name"}
        </button>
      </div>
    </div>
  );
}
