"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/admin/form-shell";
import { acceptNdaAsInvestorAction, acceptNdaByTokenAction } from "@/lib/development/server/data-room/data-room-viewer-actions";

/** Typed-name confidentiality acknowledgement. Not a certified e-signature. */
export function NdaForm({ ndaText, roomId, token }: { ndaText: string; roomId?: string; token?: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      setErr(null);
      const r = token ? await acceptNdaByTokenAction(token, name, consent) : await acceptNdaAsInvestorAction(roomId ?? "", name, consent);
      if (!r.ok) setErr(r.error);
      else router.refresh();
    });
  return (
    <div className="card p-6 flex flex-col gap-4 max-w-xl">
      <h2 className="text-[15px] font-semibold text-ink">Confidentiality terms</h2>
      <p className="text-[13px] text-ink-2 whitespace-pre-wrap">{ndaText}</p>
      <label className="flex items-start gap-2 text-[13px] text-ink-2">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
        <span>I have read and accept these terms. My name, time, IP address and browser are recorded.</span>
      </label>
      <input className={inputCls} placeholder="Type your full name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      {err ? <p className="text-[13px] text-danger">{err}</p> : null}
      <div><Button onClick={submit} disabled={pending || !consent || name.trim().length < 3}>{pending ? "Saving..." : "Accept and enter"}</Button></div>
      <p className="text-[11px] text-ink-3">Typed-name acknowledgement; not a certified digital signature.</p>
    </div>
  );
}
