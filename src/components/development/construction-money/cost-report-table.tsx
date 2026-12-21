"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { inputCls } from "@/components/admin/form-shell";
import { formatMinorGrouped, minorToDecimal } from "@/lib/development/construction-money/cost-control-pure";
import { setCostToCompleteOverride } from "@/lib/development/server/construction-money/cost-report-actions";

interface Row {
  categoryId: string;
  code: string;
  name: string;
  original: string;
  approvedCo: string;
  revised: string;
  committed: string;
  incurred: string;
  paid: string;
  retention: string;
  ctc: string;
  autoCtc: string;
  afc: string;
  variance: string;
  variancePct: number | null;
  pending: string;
  overridden: boolean;
  overrideNote: string | null;
  overrideSetBy: string | null;
  overrideSetAt: string | null;
  percentComplete: number | null;
  isOverrun: boolean;
  isUnbudgeted: boolean;
  canOverride: boolean;
}
interface Totals {
  original: string; approvedCo: string; revised: string; committed: string; incurred: string;
  paid: string; retention: string; ctc: string; afc: string; variance: string; pending: string; percentComplete: number | null;
}

const f = (v: string) => formatMinorGrouped(v, "USD").replace(" USD", "");

export function CostReportTable({ projectId, slug, rows, totals }: { projectId: string; slug: string; rows: Row[]; totals: Totals }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [editing, setEditing] = React.useState<Row | null>(null);
  const [amount, setAmount] = React.useState("");
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  function save(clear: boolean) {
    if (!editing) return;
    setError(null);
    start(async () => {
      const r = await setCostToCompleteOverride({
        projectId,
        categoryId: editing.categoryId,
        amount: clear ? "" : amount,
        note: clear ? "" : note,
        slug,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setEditing(null);
      router.refresh();
    });
  }

  const tdNum = "num whitespace-nowrap";
  return (
    <div className="space-y-3">
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Category</th>
                <th className="num">Original budget</th>
                <th className="num">Approved COs</th>
                <th className="num">Revised budget</th>
                <th className="num">Committed</th>
                <th className="num">Invoiced / incurred</th>
                <th className="num">Paid</th>
                <th className="num">Retention held</th>
                <th className="num">Cost to complete</th>
                <th className="num">Anticipated final</th>
                <th className="num">Variance</th>
                <th className="num">% complete</th>
                <th className="num">Pending COs</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.categoryId} className={r.isOverrun ? "bg-danger/5" : undefined}>
                  <td>
                    <div className="row-title">{r.name}</div>
                    <div className="text-[11px] text-ink-3 font-mono">{r.code}</div>
                    {r.isUnbudgeted && <HandoffBadge tone="warn">Unbudgeted</HandoffBadge>}
                  </td>
                  <td className={tdNum}>{f(r.original)}</td>
                  <td className={tdNum}>{f(r.approvedCo)}</td>
                  <td className={tdNum}>{f(r.revised)}</td>
                  <td className={tdNum}>{f(r.committed)}</td>
                  <td className={tdNum}>{f(r.incurred)}</td>
                  <td className={tdNum}>{f(r.paid)}</td>
                  <td className={tdNum}>{f(r.retention)}</td>
                  <td className={tdNum}>
                    {f(r.ctc)}
                    {r.overridden && (
                      <div className="text-[11px] text-ink-3" title={r.overrideNote ?? ""}>manual (est. {f(r.autoCtc)})
                        {r.overrideSetBy ? ` · ${r.overrideSetBy}` : ""}{r.overrideSetAt ? ` · ${r.overrideSetAt.slice(0, 10)}` : ""}
                      </div>
                    )}
                    {r.canOverride && (
                      <button
                        className="block text-[11px] text-ink-3 underline"
                        onClick={() => {
                          setEditing(r);
                          setAmount(r.overridden ? minorToDecimal(BigInt(r.ctc)) : "");
                          setNote(r.overrideNote ?? "");
                          setError(null);
                        }}
                      >
                        {r.overridden ? "edit" : "override"}
                      </button>
                    )}
                  </td>
                  <td className={tdNum}>{f(r.afc)}</td>
                  <td className={`${tdNum} ${r.isOverrun ? "text-danger font-medium" : "text-ok"}`}>
                    {BigInt(r.variance) > 0n ? "+" : ""}{f(r.variance)}
                    {r.variancePct !== null && <div className="text-[11px]">{r.variancePct > 0 ? "+" : ""}{r.variancePct.toFixed(2)}%</div>}
                  </td>
                  <td className={tdNum}>{r.percentComplete === null ? "-" : `${r.percentComplete.toFixed(1)}%`}</td>
                  <td className={tdNum}>{BigInt(r.pending) === 0n ? "-" : f(r.pending)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-medium">
                <td>Total (USD)</td>
                <td className={tdNum}>{f(totals.original)}</td>
                <td className={tdNum}>{f(totals.approvedCo)}</td>
                <td className={tdNum}>{f(totals.revised)}</td>
                <td className={tdNum}>{f(totals.committed)}</td>
                <td className={tdNum}>{f(totals.incurred)}</td>
                <td className={tdNum}>{f(totals.paid)}</td>
                <td className={tdNum}>{f(totals.retention)}</td>
                <td className={tdNum}>{f(totals.ctc)}</td>
                <td className={tdNum}>{f(totals.afc)}</td>
                <td className={`${tdNum} ${BigInt(totals.variance) > 0n ? "text-danger" : "text-ok"}`}>{BigInt(totals.variance) > 0n ? "+" : ""}{f(totals.variance)}</td>
                <td className={tdNum}>{totals.percentComplete === null ? "-" : `${totals.percentComplete.toFixed(1)}%`}</td>
                <td className={tdNum}>{f(totals.pending)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-ink-3 max-w-[900px]">
        Variance = anticipated final cost minus revised budget (positive = overrun, highlighted). Cost to complete (estimate) =
        max(revised budget - committed - uncommitted spend, 0) + unclaimed value on open commitments. Pending change orders
        (requested / under review) are exposure only and are not in the revised budget. Invoiced / incurred counts issued bills
        (subtotal) plus payments not tied to a bill.
      </p>

      {editing && (
        <div className="card p-4 space-y-2 max-w-xl">
          <div className="label">Manual cost to complete - {editing.name} (USD)</div>
          <input className={`${inputCls} w-full`} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Estimated cost still to be incurred, USD" />
          <input className={`${inputCls} w-full`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (e.g. re-tendered, quote received)" />
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <button disabled={pending} className="btn btn-dark btn-sm" onClick={() => save(false)}>Save override</button>
            {editing.overridden && <button disabled={pending} className="btn btn-secondary btn-sm" onClick={() => save(true)}>Use estimate again</button>}
            <button className="btn btn-secondary btn-sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
