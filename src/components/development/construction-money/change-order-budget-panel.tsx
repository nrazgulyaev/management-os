"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HandoffBadge } from "@/components/dashboard/primitives";
import { selectCls } from "@/components/admin/form-shell";
import { formatMinorGrouped } from "@/lib/development/construction-money/cost-control-pure";
import { applyChangeOrderToBudget } from "@/lib/development/server/construction-money/change-order-budget-actions";

export function ChangeOrderBudgetPanel({
  changeOrderId,
  status,
  impactMinor,
  impactCurrency,
  applied,
  reversed,
  appliedUsdMinor,
  categoryLabel,
  commitmentLabel,
  categories,
  commitments,
}: {
  changeOrderId: string;
  status: string;
  impactMinor: string;
  impactCurrency: string;
  applied: boolean;
  reversed: boolean;
  appliedUsdMinor: string | null;
  categoryLabel: string | null;
  commitmentLabel: string | null;
  categories: Array<{ id: string; label: string }>;
  commitments: Array<{ id: string; label: string }>;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [categoryId, setCategoryId] = React.useState("");
  const [commitmentId, setCommitmentId] = React.useState("");
  const approved = ["approved", "in_progress", "completed"].includes(status);
  const exposure = ["requested", "under_review"].includes(status);

  function apply() {
    setError(null);
    start(async () => {
      const r = await applyChangeOrderToBudget({ changeOrderId, categoryId, commitmentId: commitmentId || null });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-2 text-sm">
      {applied && !reversed && (
        <>
          <HandoffBadge tone="ok">Applied to revised budget</HandoffBadge>
          <p>
            {appliedUsdMinor ? formatMinorGrouped(appliedUsdMinor, "USD") : "-"} added to {categoryLabel ?? "the category"}
            {commitmentLabel ? `, and to commitment ${commitmentLabel}` : ""}. Applied once; approving again changes nothing.
          </p>
        </>
      )}
      {reversed && <HandoffBadge tone="soft">Reversed (cancelled after approval)</HandoffBadge>}
      {exposure && (
        <p className="text-ink-3">
          Pending: {formatMinorGrouped(impactMinor, impactCurrency)} is shown as exposure on the cost report and is not in the revised budget until approved.
        </p>
      )}
      {approved && !applied && !reversed && (
        <div className="space-y-2 max-w-md">
          <HandoffBadge tone="warn">Approved - not applied to the budget yet</HandoffBadge>
          <select className={`${selectCls} w-full`} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Cost category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <select className={`${selectCls} w-full`} value={commitmentId} onChange={(e) => setCommitmentId(e.target.value)}>
            <option value="">No commitment (budget only)</option>
            {commitments.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <button disabled={pending || !categoryId} className="btn btn-dark btn-sm" onClick={apply}>
            {pending ? "Applying..." : "Apply to revised budget"}
          </button>
          {error && <p className="text-danger">{error}</p>}
        </div>
      )}
      {!approved && !exposure && !applied && <p className="text-ink-3">Not applied: only approved change orders change the budget.</p>}
    </div>
  );
}
