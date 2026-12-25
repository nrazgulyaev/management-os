"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { clearUnitSelection, selectUnitOption, submitUnitSelections } from "@/lib/buyer-portal/selection-actions";

export interface PickerOption {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  priceMinor: string;
  priceLabel: string;
  leadTimeDays: number | null;
}
export interface PickerCategory {
  id: string;
  name: string;
  description: string | null;
  deadlineLabel: string | null;
  locked: boolean;
  /** none | draft | submitted | approved | rejected */
  status: string;
  selectedOptionId: string | null;
  reviewNote: string | null;
  options: PickerOption[];
}

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft - not submitted yet",
  submitted: "Submitted - awaiting approval",
  approved: "Approved",
  rejected: "Needs a change",
};

function usd(minor: bigint): string {
  const whole = (minor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (minor % 100n).toString().padStart(2, "0");
  return `$${whole}${cents === "00" ? "" : "." + cents}`;
}

export function SelectionPicker({ unitId, categories }: { unitId: string; categories: PickerCategory[] }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const total = categories.reduce((sum, c) => {
    if (c.status === "rejected" || !c.selectedOptionId) return sum;
    const o = c.options.find((x) => x.id === c.selectedOptionId);
    return sum + (o ? BigInt(o.priceMinor) : 0n);
  }, 0n);
  const hasDraft = categories.some((c) => c.status === "draft" && !c.locked);

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, okNotice?: string) {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Something went wrong.");
      else if (okNotice) setNotice(okNotice);
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {categories.map((c) => {
        const editable = !c.locked && (c.status === "none" || c.status === "draft" || c.status === "rejected");
        return (
          <section key={c.id} className="rounded-lg border border-line-soft bg-surface">
            <div className="p-5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg text-ink">{c.name}</h3>
                {c.description && <p className="text-sm text-ink-secondary mt-0.5">{c.description}</p>}
                <p className="text-xs text-ink-tertiary mt-1">
                  {c.deadlineLabel ? (c.locked ? `Closed on ${c.deadlineLabel}` : `Choose by ${c.deadlineLabel}`) : "No deadline"}
                </p>
              </div>
              <div className="text-xs text-ink-secondary">{c.locked && c.status === "none" ? "Closed - no choice made" : STATUS_LABEL[c.status] ?? "Not chosen yet"}</div>
            </div>
            {c.status === "rejected" && c.reviewNote && <p className="px-5 pb-3 text-sm text-danger">Our team said: {c.reviewNote}</p>}
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 p-5 pt-0">
              {c.options.map((o) => {
                const selected = c.selectedOptionId === o.id;
                return (
                  <li key={o.id}>
                    <button
                      type="button"
                      disabled={!editable || pending}
                      onClick={() => run(() => selectUnitOption({ unitId, categoryId: c.id, optionId: o.id }))}
                      className={`w-full text-left rounded-md border p-3 flex gap-3 transition-colors ${
                        selected ? "border-accent bg-muted" : "border-line-soft hover:bg-muted"
                      } ${!editable ? "cursor-default opacity-90" : ""}`}
                      aria-pressed={selected}
                    >
                      {o.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={o.imageUrl} alt="" className="h-16 w-16 rounded object-cover shrink-0" />
                      )}
                      <span className="min-w-0">
                        <span className="block text-sm text-ink">{o.name}</span>
                        <span className="block text-sm font-mono text-ink-secondary">{o.priceLabel}</span>
                        {o.description && <span className="block text-xs text-ink-tertiary mt-0.5">{o.description}</span>}
                        {o.leadTimeDays != null && <span className="block text-xs text-ink-tertiary">Lead time {o.leadTimeDays} days</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {editable && c.selectedOptionId && (
              <div className="px-5 pb-4">
                <button
                  type="button"
                  className="text-xs text-ink-secondary underline"
                  disabled={pending}
                  onClick={() => run(() => clearUnitSelection({ unitId, categoryId: c.id }))}
                >
                  Remove my choice
                </button>
              </div>
            )}
          </section>
        );
      })}

      <div className="rounded-lg border border-line-soft bg-surface p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs uppercase tracking-wide text-ink-tertiary">Upgrades total (excluding rejected)</div>
          <div className="font-mono text-2xl text-ink">{usd(total)}</div>
          <p className="text-xs text-ink-tertiary mt-1 max-w-md">
            An estimate of the extra price over your contract. Nothing is charged by choosing: approved upgrades are added to your contract by a
            formal amendment that we send you.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button disabled={pending || !hasDraft} onClick={() => run(() => submitUnitSelections({ unitId }), "Submitted. Our team will review your choices.")}>
            {pending ? "Working…" : "Submit my choices"}
          </Button>
          {error && <p className="text-sm text-danger">{error}</p>}
          {notice && <p className="text-sm text-success">{notice}</p>}
        </div>
      </div>
    </div>
  );
}
