"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  approvePayoutAccountAction,
  rejectPayoutAccountAction,
  saveInvestorClassificationAction,
} from "@/lib/development/server/investor-bank-actions";
import { errorText } from "@/lib/errors/user-error-pure";

const inputCls = "rounded-sm border border-line-soft bg-surface px-3 py-1.5 text-xs";

export function BankRequestControls({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Failed.");
      else router.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy} className="rounded-sm bg-accent px-3 py-1.5 text-xs text-ink-inverse disabled:opacity-50" onClick={() => run(() => approvePayoutAccountAction(requestId))}>
        Approve
      </button>
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Rejection reason" className={`${inputCls} min-w-[220px]`} />
      <button type="button" disabled={busy} className="rounded-sm border border-line-soft px-3 py-1.5 text-xs disabled:opacity-50" onClick={() => run(() => rejectPayoutAccountAction(requestId, reason))}>
        Reject
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}

export interface ClassificationValues {
  investorKind: string;
  residencyStatus: string;
  taxResidencyCountry: string;
  accreditation: string;
  accreditationEvidence: string;
  isPep: boolean;
  pepNote: string;
  sourceOfFunds: string;
}

export function ClassificationForm({ investorId, initial }: { investorId: string; initial: ClassificationValues }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof ClassificationValues>(k: K, val: ClassificationValues[K]) => setV((p) => ({ ...p, [k]: val }));
  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await saveInvestorClassificationAction(investorId, v);
      setMsg(res.ok ? { ok: true, text: "Saved." } : { ok: false, text: res.error });
      if (res.ok) router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
      <label className="flex flex-col gap-1">Type
        <select className={inputCls} value={v.investorKind} onChange={(e) => set("investorKind", e.target.value)}>
          <option value="individual">Individual</option><option value="company">Company</option>
        </select></label>
      <label className="flex flex-col gap-1">Residency
        <select className={inputCls} value={v.residencyStatus} onChange={(e) => set("residencyStatus", e.target.value)}>
          <option value="resident">Resident</option><option value="non_resident">Non-resident</option>
        </select></label>
      <label className="flex flex-col gap-1">Tax residency country (ISO-2)
        <input className={inputCls} maxLength={2} value={v.taxResidencyCountry} onChange={(e) => set("taxResidencyCountry", e.target.value)} /></label>
      <label className="flex flex-col gap-1">Accreditation
        <select className={inputCls} value={v.accreditation} onChange={(e) => set("accreditation", e.target.value)}>
          <option value="none">None</option><option value="accredited">Accredited</option><option value="professional">Professional</option>
        </select></label>
      <label className="flex flex-col gap-1 md:col-span-2">Accreditation evidence note
        <input className={inputCls} value={v.accreditationEvidence} onChange={(e) => set("accreditationEvidence", e.target.value)} /></label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={v.isPep} onChange={(e) => set("isPep", e.target.checked)} /> Investor declares PEP status</label>
      <label className="flex flex-col gap-1">PEP note
        <input className={inputCls} value={v.pepNote} onChange={(e) => set("pepNote", e.target.value)} /></label>
      <label className="flex flex-col gap-1 md:col-span-2">Source of funds
        <textarea className={inputCls} rows={2} value={v.sourceOfFunds} onChange={(e) => set("sourceOfFunds", e.target.value)} /></label>
      <div className="md:col-span-2 flex items-center gap-3">
        <button type="button" disabled={busy} onClick={save} className="rounded-sm bg-accent px-3 py-1.5 text-xs text-ink-inverse disabled:opacity-50">
          {busy ? "Saving…" : "Save classification"}
        </button>
        {msg && <span className={`text-xs ${msg.ok ? "text-ok" : "text-danger"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
