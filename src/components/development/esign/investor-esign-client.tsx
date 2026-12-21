"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/admin/form-shell";
import {
  revokeInvestorSignatureEnvelope,
  sendInvestorCommitmentForSignature,
} from "@/lib/development/server/esign/esign-actions";

export function InvestorEsignSendForm({
  commitmentId,
  defaultName,
  defaultEmail,
  hasLive,
}: {
  commitmentId: string;
  defaultName: string;
  defaultEmail: string;
  hasLive: boolean;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [name, setName] = React.useState(defaultName);
  const [email, setEmail] = React.useState(defaultEmail);
  const [err, setErr] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{ url: string; delivery: string; deliveryError?: string } | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setResult(null);
    start(async () => {
      const r = await sendInvestorCommitmentForSignature({ commitmentId, signerName: name, signerEmail: email });
      if (!r.ok) return setErr(r.error);
      setResult({ url: r.url, delivery: r.delivery, deliveryError: r.deliveryError });
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 max-w-xl">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Field label="Signer full name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={160} />
        </Field>
        <Field label="Signer email (receives link and one-time code)">
          <input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
      </div>
      <p className="text-[11px] text-ink-3">
        The investor can also sign inside the investor portal (same one-time-code check).
        {hasLive ? " Sending again withdraws the request that is currently open." : ""}
      </p>
      <div>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Sending…" : hasLive ? "Send a new signing request" : "Send for signature"}
        </Button>
      </div>
      {err && <p className="text-xs text-danger">{err}</p>}
      {result && (
        <div className="rounded-md border border-line-soft bg-muted/30 p-3 text-xs text-ink-2 flex flex-col gap-1">
          {result.delivery === "sent" ? (
            <span>Signing link emailed to the signer.</span>
          ) : result.delivery === "dry_run" ? (
            <span className="text-warn">
              Email is not configured (test mode): the link was NOT emailed. Share it with the signer yourself, or the
              investor can sign in the portal.
            </span>
          ) : (
            <span className="text-danger">Email failed ({result.deliveryError ?? "unknown"}). Share the link yourself.</span>
          )}
          <span>Private link (shown once, cannot be recovered later):</span>
          <input className={inputCls} readOnly value={result.url} onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
    </form>
  );
}

export function RevokeInvestorEnvelopeButton({ envelopeId, commitmentId }: { envelopeId: string; commitmentId: string }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [err, setErr] = React.useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        disabled={pending}
        className="btn btn-sm border border-danger/40 text-danger hover:bg-danger/5 disabled:opacity-50"
        onClick={() =>
          start(async () => {
            const r = await revokeInvestorSignatureEnvelope({ envelopeId, commitmentId });
            if (!r.ok) return setErr(r.error);
            router.refresh();
          })
        }
      >
        Revoke
      </button>
      {err && <span className="text-[11px] text-danger">{err}</span>}
    </span>
  );
}
