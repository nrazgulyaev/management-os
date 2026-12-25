"use client";

import { humanize, showDate } from "@/lib/display";
import * as React from "react";
import { useRouter } from "next/navigation";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { inputCls, selectCls } from "@/components/admin/form-shell";
import { formatMinorGrouped } from "@/lib/development/construction-money/cost-control-pure";
import type { CommitmentClaimsView, ClaimRowView } from "@/lib/development/server/construction-money/claims-queries";
import {
  approveSubcontractClaim,
  createSubcontractClaim,
  paySubcontractClaim,
  rejectSubcontractClaim,
  releaseCommitmentRetention,
  setCommitmentRetentionPercent,
  submitSubcontractClaim,
  voidSubcontractClaim,
} from "@/lib/development/server/construction-money/claim-actions";

const STATUS_TONE: Record<string, "ok" | "warn" | "danger" | "info" | "soft" | "gold"> = {
  draft: "soft",
  submitted: "warn",
  approved: "info",
  part_paid: "info",
  paid_retention_held: "gold",
  paid: "ok",
  rejected: "danger",
  void: "soft",
};
const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved - payable",
  part_paid: "Part paid",
  paid_retention_held: "Paid - retention held",
  paid: "Paid",
  rejected: "Rejected",
  void: "Void",
};

const today = () => new Date().toISOString().slice(0, 10);

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card px-[14px] py-[12px]">
      <div className="label">{label}</div>
      <div className="font-mono text-[16px] text-ink mt-1 tabular-nums">{value}</div>
      {hint && <div className="text-[11px] text-ink-3 mt-1">{hint}</div>}
    </div>
  );
}

export function ClaimsPanel({ view }: { view: CommitmentClaimsView }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [payFor, setPayFor] = React.useState<ClaimRowView | null>(null);
  const [rejectFor, setRejectFor] = React.useState<string | null>(null);
  const cur = view.commitment.currency;
  const m = (v: string) => formatMinorGrouped(v, cur);
  const open = view.commitment.status === "open" || view.commitment.status === "partially_paid";

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, ok?: string) {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        setError(r.error ?? "Failed.");
        return;
      }
      if (ok) setNotice(ok);
      router.refresh();
    });
  }

  // --- new claim form ---
  const [mode, setMode] = React.useState<"amount" | "percent_to_date">("amount");
  const [amount, setAmount] = React.useState("");
  const [pct, setPct] = React.useState("");
  const [ret, setRet] = React.useState("");
  const [pStart, setPStart] = React.useState("");
  const [pEnd, setPEnd] = React.useState("");
  const [desc, setDesc] = React.useState("");
  const [vendorId, setVendorId] = React.useState("");

  // --- pay form ---
  const [bank, setBank] = React.useState(view.bankAccounts[0]?.id ?? "");
  const [payDate, setPayDate] = React.useState(today());
  const [payAmt, setPayAmt] = React.useState("");

  // --- release form ---
  const [relType, setRelType] = React.useState<"practical_completion" | "end_of_defects" | "partial" | "other">("practical_completion");
  const [relAmt, setRelAmt] = React.useState("");
  const [relNote, setRelNote] = React.useState("");
  const [rejectReason, setRejectReason] = React.useState("");
  const [defRet, setDefRet] = React.useState(view.commitment.retentionPercent);

  return (
    <section className="space-y-4">
      <div className="label">Progress claims &amp; retention</div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi
          label="Commitment value"
          value={m(view.commitment.valueMinor)}
          hint={
            view.commitment.variationsMinor !== "0"
              ? `${m(view.commitment.originalValueMinor)} original + ${m(view.commitment.variationsMinor)} approved variations`
              : "No approved variations"
          }
        />
        <Kpi label="Claimed to date" value={m(view.totals.claimedMinor)} hint={`${m(view.totals.remainingClaimableMinor)} still claimable`} />
        <Kpi label="Retention held" value={m(view.totals.retentionBalanceMinor)} hint={`${m(view.totals.withheldMinor)} withheld - ${m(view.totals.releasedMinor)} released`} />
        <Kpi label="Payable now" value={m(view.totals.payableNowMinor)} hint="Net of held retention" />
        <Kpi label="Default retention" value={`${view.commitment.retentionPercent}%`} hint="Applied to each new claim" />
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}
      {notice && <p className="text-sm text-ok">{notice}</p>}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>#</th>
                <th>Period</th>
                <th className="num">Claimed</th>
                <th className="num">% complete</th>
                <th className="num">Retention</th>
                <th className="num">Net payable</th>
                <th className="num">Paid</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {view.claims.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-ink-3 text-sm py-6 text-center">
                    No claims yet. Raise the first progress claim below.
                  </td>
                </tr>
              )}
              {view.claims.map((c) => (
                <tr key={c.id}>
                  <td className="font-mono text-xs">{c.claimNumber}</td>
                  <td className="text-xs">
                    {c.periodStart || c.periodEnd ? `${showDate(c.periodStart)} to ${showDate(c.periodEnd)}` : "-"}
                    {c.description && <div className="text-ink-3">{c.description}</div>}
                  </td>
                  <td className="num">{m(c.grossMinor)}</td>
                  <td className="num">{(c.percentCompleteBps / 100).toFixed(2)}%</td>
                  <td className="num">
                    {m(c.retentionMinor)} <span className="text-ink-3 text-[11px]">({c.retentionPercent}%)</span>
                  </td>
                  <td className="num">{m(c.netPayableMinor)}</td>
                  <td className="num">{m(c.paidMinor)}</td>
                  <td>
                    <HandoffBadge tone={STATUS_TONE[c.displayStatus] ?? "soft"}>{STATUS_LABEL[c.displayStatus] ?? c.displayStatus}</HandoffBadge>
                    {c.rejectionReason && <div className="text-[11px] text-ink-3 mt-1">{humanize(c.rejectionReason)}</div>}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      {c.status === "draft" && (
                        <button disabled={pending} className="btn btn-dark btn-sm" onClick={() => run(() => submitSubcontractClaim({ claimId: c.id }))}>
                          Submit
                        </button>
                      )}
                      {c.status === "submitted" && (
                        <>
                          <button disabled={pending} className="btn btn-dark btn-sm" onClick={() => run(() => approveSubcontractClaim({ claimId: c.id }), "Claim approved - a payable invoice was created.")}>
                            Approve
                          </button>
                          <button disabled={pending} className="btn btn-secondary btn-sm" onClick={() => { setRejectFor(c.id); setRejectReason(""); }}>
                            Reject
                          </button>
                        </>
                      )}
                      {c.status === "approved" && BigInt(c.payableNowMinor) > 0n && (
                        <button disabled={pending} className="btn btn-dark btn-sm" onClick={() => { setPayFor(c); setPayAmt(""); }}>
                          Pay {m(c.payableNowMinor)}
                        </button>
                      )}
                      {["draft", "submitted", "approved"].includes(c.status) && BigInt(c.paidMinor) === 0n && BigInt(c.retentionReleasedMinor) === 0n && (
                        <button disabled={pending} className="btn btn-secondary btn-sm" onClick={() => run(() => voidSubcontractClaim({ claimId: c.id }))}>
                          Void
                        </button>
                      )}
                      {c.invoiceId && (
                        <a className="btn btn-secondary btn-sm" href={`/development-os/finance/invoices/${c.invoiceId}`}>
                          Invoice {c.invoiceNumber}
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {rejectFor && (
        <div className="card p-4 space-y-2 max-w-xl">
          <div className="label">Reject claim - reason</div>
          <input className={`${inputCls} w-full`} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Why is it rejected?" />
          <div className="flex gap-2">
            <button disabled={pending} className="btn btn-dark btn-sm" onClick={() => run(async () => { const r = await rejectSubcontractClaim({ claimId: rejectFor, reason: rejectReason }); if (r.ok) setRejectFor(null); return r; })}>
              Confirm reject
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setRejectFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {payFor && (
        <div className="card p-4 space-y-2 max-w-xl">
          <div className="label">Pay claim #{payFor.claimNumber} (via the invoice payment path)</div>
          {view.bankAccounts.length === 0 ? (
            <p className="text-sm text-danger">No active {cur} bank account. Add one under Finance - Bank accounts.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select className={selectCls} value={bank} onChange={(e) => setBank(e.target.value)}>
                {view.bankAccounts.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
              <input type="date" className={inputCls} value={payDate} onChange={(e) => setPayDate(e.target.value)} />
              <input className={inputCls} value={payAmt} onChange={(e) => setPayAmt(e.target.value)} placeholder={`Amount (blank = ${m(payFor.payableNowMinor)})`} />
            </div>
          )}
          <div className="flex gap-2">
            <button
              disabled={pending || !bank}
              className="btn btn-dark btn-sm"
              onClick={() => run(async () => {
                const r = await paySubcontractClaim({ claimId: payFor.id, bankAccountId: bank, paymentDate: payDate, amount: payAmt || undefined });
                if (r.ok) { setPayFor(null); setNotice(`Payment recorded (${r.transactionCode}).`); }
                return r;
              })}
            >
              Record payment
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setPayFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {open && (
        <div className="card p-4 space-y-3">
          <div className="label">New progress claim</div>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1.5"><input type="radio" checked={mode === "amount"} onChange={() => setMode("amount")} /> Claim an amount</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={mode === "percent_to_date"} onChange={() => setMode("percent_to_date")} /> Claim by % complete to date</label>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {mode === "amount" ? (
              <input className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={`This period (${cur})`} />
            ) : (
              <input className={inputCls} value={pct} onChange={(e) => setPct(e.target.value)} placeholder="Cumulative % complete" />
            )}
            <input className={inputCls} value={ret} onChange={(e) => setRet(e.target.value)} placeholder={`Retention % (default ${view.commitment.retentionPercent})`} />
            <input type="date" className={inputCls} value={pStart} onChange={(e) => setPStart(e.target.value)} title="Period start" />
            <input type="date" className={inputCls} value={pEnd} onChange={(e) => setPEnd(e.target.value)} title="Period end" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
            <input className={inputCls} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description (e.g. Foundations, level 1 slab)" />
            <select className={selectCls} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">Vendor (optional)</option>
              {view.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
          <button
            disabled={pending}
            className="btn btn-dark btn-sm"
            onClick={() => run(async () => {
              const r = await createSubcontractClaim({
                commitmentId: view.commitment.id,
                mode,
                amount: mode === "amount" ? amount : undefined,
                percentToDate: mode === "percent_to_date" ? pct : undefined,
                retentionPercent: ret || null,
                periodStart: pStart || null,
                periodEnd: pEnd || null,
                description: desc || null,
                vendorId: vendorId || null,
              });
              if (r.ok) { setAmount(""); setPct(""); setDesc(""); }
              return r;
            }, "Draft claim created. Submit it for approval.")}
          >
            Create draft claim
          </button>
          <p className="text-[11px] text-ink-3">
            Claims are capped at the commitment value including approved variations. Retention is rounded half-up to the minor unit.
          </p>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card p-4 space-y-2">
          <div className="label">Retention ledger</div>
          <div className="text-sm text-ink-2">
            Withheld {m(view.totals.withheldMinor)} - released {m(view.totals.releasedMinor)} = <b>held {m(view.totals.retentionBalanceMinor)}</b>
          </div>
          {BigInt(view.totals.retentionBalanceMinor) > 0n ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <select className={selectCls} value={relType} onChange={(e) => setRelType(e.target.value as typeof relType)}>
                  <option value="practical_completion">Practical completion</option>
                  <option value="end_of_defects">End of defects period</option>
                  <option value="partial">Partial release</option>
                  <option value="other">Other</option>
                </select>
                <input className={inputCls} value={relAmt} onChange={(e) => setRelAmt(e.target.value)} placeholder={`Amount (blank = all ${m(view.totals.retentionBalanceMinor)})`} />
              </div>
              <input className={`${inputCls} w-full`} value={relNote} onChange={(e) => setRelNote(e.target.value)} placeholder="Reason (works accepted, defects period over...)" />
              <button
                disabled={pending}
                className="btn btn-dark btn-sm"
                onClick={() => run(async () => {
                  const r = await releaseCommitmentRetention({ commitmentId: view.commitment.id, amount: relAmt || undefined, releaseType: relType, note: relNote });
                  if (r.ok) { setRelAmt(""); setRelNote(""); }
                  return r;
                }, "Retention released - it is now payable on the claim invoices.")}
              >
                Release retention
              </button>
              <p className="text-[11px] text-ink-3">Released retention becomes payable on the claim invoices; pay it with the Pay button above.</p>
            </>
          ) : (
            <p className="text-sm text-ink-3">No retention is currently held.</p>
          )}
          <div className="flex items-center gap-2 pt-2">
            <span className="text-[12px] text-ink-3">Default retention %</span>
            <input className={`${inputCls} w-24`} value={defRet} onChange={(e) => setDefRet(e.target.value)} />
            <button disabled={pending} className="btn btn-secondary btn-sm" onClick={() => run(() => setCommitmentRetentionPercent({ commitmentId: view.commitment.id, percent: defRet }), "Default retention saved.")}>
              Save
            </button>
          </div>
        </div>
        <div className="card p-4">
          <div className="label mb-2">Release history</div>
          {view.releases.length === 0 ? (
            <p className="text-sm text-ink-3">No releases yet.</p>
          ) : (
            <ul className="text-sm space-y-1.5">
              {view.releases.map((r) => (
                <li key={r.id}>
                  <span className="font-mono">{m(r.amountMinor)}</span> - {r.releaseType.replace(/_/g, " ")} - {r.createdAt.slice(0, 10)}
                  <div className="text-[11px] text-ink-3">{r.note}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
