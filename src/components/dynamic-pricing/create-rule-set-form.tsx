"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createPricingRuleSetAction } from "@/features/dynamic-pricing/actions";
import { majorToMinor, ruleSetCodeFrom } from "@/features/dynamic-pricing/rule-form-pure";
import { filledFields } from "@/lib/forms/form-values-pure";
import { Field } from "@/components/ui/field";

export interface RulePlaces {
  projects: { id: string; label: string }[];
  villas: { id: string; label: string }[];
}

/** The first step: who the prices are for and the base price. Rules are added on the next page. */
export function CreateRuleSetForm({ projects, villas, onCancel, start: from }: RulePlaces & { /** The villa the person came from: its starting price is the first base price. */ start?: { villaId: string; base: number | null }; onSuccess?: () => void; onCancel?: () => void }) {
  const router = useRouter();
  const [scope, setScope] = React.useState(from ? "villa" : "global");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { base, min, max, ...rest } = filledFields(new FormData(e.currentTarget)) as Record<string, string>;
    if (min && max && Number(min) > Number(max)) {
      setError("The lowest price is above the highest one.");
      return;
    }
    setError(null);
    const out = new FormData();
    for (const [key, value] of Object.entries(rest)) out.append(key, value);
    out.append("ruleSetCode", ruleSetCodeFrom(rest.name ?? "", Math.random().toString(36).slice(2, 7)));
    out.append("baseRateMinor", String(majorToMinor(base)));
    if (min) out.append("minRateMinor", String(majorToMinor(min)));
    if (max) out.append("maxRateMinor", String(majorToMinor(max)));
    start(async () => {
      const result = await createPricingRuleSetAction(null, out);
      if (!result.ok) setError(result.error);
      else router.push(`/dashboard/pricing/rule-sets/${result.id}`);
    });
  }

  return (
    <form className="pop-form even" onSubmit={save}>
      <Field label="Name" htmlFor="new-set-name">
        <input id="new-set-name" className="input" name="name" required minLength={2} placeholder="Prices for this year" />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Who it is for" htmlFor="new-set-scope">
          <select id="new-set-scope" className="select" name="scopeType" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="global">All villas</option>
            {projects.length > 0 && <option value="project">One project</option>}
            {villas.length > 0 && <option value="villa">One villa</option>}
          </select>
        </Field>
        {scope === "project" && (
          <Field label="Project" htmlFor="new-set-project">
            <select id="new-set-project" className="select" name="projectId" required>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {scope === "villa" && (
          <Field label="Villa" htmlFor="new-set-villa">
            <select id="new-set-villa" className="select" name="villaId" defaultValue={from?.villaId} required>
              {villas.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-4">
        <Field label="Base price of a night" htmlFor="new-set-base">
          <input id="new-set-base" className="input" name="base" type="number" min={0} step="any" inputMode="decimal" required defaultValue={from?.base ?? undefined} placeholder="250" />
        </Field>
        <Field label="Currency" htmlFor="new-set-currency">
          <input id="new-set-currency" className="input" name="currency" required minLength={3} maxLength={8} defaultValue="USD" />
        </Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Never below (optional)" htmlFor="new-set-min">
          <input id="new-set-min" className="input" name="min" type="number" min={0} step="any" inputMode="decimal" />
        </Field>
        <Field label="Never above (optional)" htmlFor="new-set-max">
          <input id="new-set-max" className="input" name="max" type="number" min={0} step="any" inputMode="decimal" />
        </Field>
      </div>
      {error && (
        <p className="pop-problem" role="alert">
          {error}
        </p>
      )}
      <div className="pop-foot">
        {onCancel && (
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-accent" disabled={busy}>
          {busy ? "Making" : "Make price rules"}
        </button>
      </div>
    </form>
  );
}
