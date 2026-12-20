"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requestSigningCode, submitSignature, verifySigningCode } from "@/lib/esign/signer-actions";

const box = "rounded-2xl border border-line-soft bg-surface p-6 flex flex-col gap-3";
const input = "w-full rounded border border-line-soft bg-surface px-3 py-2 text-sm text-ink";

export function SignerFlow(props: {
  token: string;
  status: string;
  signedAt: string | null;
  emailMasked: string;
  expectedName: string;
  otpSent: boolean;
  otpVerified: boolean;
  consentText: string;
  expiresAt: string;
  otpTtlMinutes: number;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [msg, setMsg] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState(props.expectedName);
  const [consent, setConsent] = React.useState(false);
  const [codeSent, setCodeSent] = React.useState(props.otpSent);
  const [verified, setVerified] = React.useState(props.otpVerified);
  const [done, setDone] = React.useState(props.status === "signed");

  if (done) {
    return (
      <section className={box}>
        <h2 className="text-lg font-semibold text-ink">Signed</h2>
        <p className="text-sm text-ink-2">
          Your electronic signature has been recorded
          {props.signedAt ? ` on ${new Date(props.signedAt).toUTCString()}` : ""}. You can close this page. The sender
          holds the audit evidence for this signature.
        </p>
      </section>
    );
  }

  function sendCode() {
    setErr(null);
    setMsg(null);
    start(async () => {
      const r = await requestSigningCode(props.token);
      if (!r.ok) return setErr(r.error);
      setCodeSent(true);
      if (r.testMode) {
        setErr(
          "Email delivery is not configured on this platform (test mode), so the code was NOT emailed. Ask the sender to enable email delivery.",
        );
      } else if (r.deliveryFailed) {
        setErr("We could not send the email. Please try again in a minute.");
      } else {
        setMsg(`A 6-digit code was sent to ${r.to}. It expires in ${r.expiresMinutes} minutes.`);
      }
    });
  }

  function verify(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    start(async () => {
      const r = await verifySigningCode(props.token, code);
      if (!r.ok) {
        setErr(r.error);
        if (/new link|withdrawn|changed|expired/i.test(r.error) && !/code has expired/i.test(r.error)) router.refresh();
        return;
      }
      setVerified(true);
      setMsg("Code verified. You can now sign.");
    });
  }

  function sign(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    start(async () => {
      const r = await submitSignature(props.token, name, consent);
      if (!r.ok) return setErr(r.error);
      setDone(true);
      router.refresh();
    });
  }

  return (
    <>
      <section className={box}>
        <h2 className="text-sm font-semibold text-ink">1. Confirm it is you</h2>
        <p className="text-sm text-ink-2">
          We email a one-time code to <b>{props.emailMasked}</b>. Link valid until{" "}
          {new Date(props.expiresAt).toUTCString()}.
        </p>
        {!verified && (
          <>
            <div>
              <Button type="button" variant="secondary" size="sm" onClick={sendCode} disabled={pending}>
                {codeSent ? "Send a new code" : "Email me a code"}
              </Button>
            </div>
            {codeSent && (
              <form onSubmit={verify} className="flex flex-wrap items-center gap-2">
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={12}
                  placeholder="6-digit code"
                  className={`${input} max-w-[10rem] tracking-widest`}
                />
                <Button type="submit" variant="primary" size="sm" disabled={pending || code.replace(/\s/g, "").length !== 6}>
                  Verify
                </Button>
              </form>
            )}
          </>
        )}
        {verified && <p className="text-sm text-ok">Code verified.</p>}
      </section>

      <section className={`${box} ${verified ? "" : "opacity-50 pointer-events-none"}`}>
        <h2 className="text-sm font-semibold text-ink">2. Sign</h2>
        <form onSubmit={sign} className="flex flex-col gap-3">
          <p className="text-xs text-ink-2">{props.consentText}</p>
          <label className="text-xs text-ink-2">
            Full legal name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              maxLength={160}
              required
              className={`${input} mt-1`}
            />
          </label>
          <label className="flex items-start gap-2 text-xs text-ink-2">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
            <span>I have read the contract summary and consent to sign it electronically.</span>
          </label>
          <div>
            <Button type="submit" variant="primary" size="sm" disabled={pending || !consent || name.trim().length < 2 || !verified}>
              {pending ? "Working…" : "Sign contract"}
            </Button>
          </div>
        </form>
      </section>

      {msg && <p className="text-sm text-ok">{msg}</p>}
      {err && <p className="text-sm text-danger">{err}</p>}
    </>
  );
}
