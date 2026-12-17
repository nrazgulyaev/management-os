"use client";

/**
 * Project pricing rule card (Sales tab).
 *
 * Shows the rule reservations use to lock a unit's price, and lets staff
 * create or edit it. Without a rule no reservation can be created, so an
 * empty state says so plainly.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { savePricingRuleAction } from "@/lib/development/server/pricing-rule-actions";
import {
  FREQUENCIES_BY_TYPE,
  validatePricingRule,
} from "@/lib/development/pricing-rule-input";
import type {
  EscalationFrequency,
  EscalationStartTrigger,
  PricingRuleType,
} from "@/lib/development/types/pricing";

export interface PricingRuleView {
  ruleType: PricingRuleType;
  basePriceUsd: number;
  escalationPercent: number;
  escalationFrequency: EscalationFrequency | null;
  escalationStartTrigger: EscalationStartTrigger;
  escalationStartValue: string | null;
  ceilingPriceUsd: number | null;
  notes: string | null;
}

const TYPE_LABEL: Record<PricingRuleType, string> = {
  manual: "Fixed price",
  time_based: "Rises over time",
  progress_based: "Rises with construction progress",
};

const FREQ_LABEL: Record<EscalationFrequency, string> = {
  monthly: "every month",
  per_5_progress_pct: "every 5% of progress",
  per_10_progress_pct: "every 10% of progress",
  per_milestone: "every milestone",
};

const TRIGGER_LABEL: Record<EscalationStartTrigger, string> = {
  sales_start: "Sales start",
  construction_start: "Construction start",
  fixed_date: "A fixed date",
};

function usd(n: number): string {
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function describe(rule: PricingRuleView): string {
  if (rule.ruleType === "manual") return `${usd(rule.basePriceUsd)} per unit, fixed.`;
  const freq = rule.escalationFrequency ? FREQ_LABEL[rule.escalationFrequency] : "";
  const cap = rule.ceilingPriceUsd ? `, capped at ${usd(rule.ceilingPriceUsd)}` : "";
  return `${usd(rule.basePriceUsd)} per unit, +${rule.escalationPercent}% ${freq}${cap}.`;
}

export function PricingRuleCard({
  projectId,
  rule,
  canEdit,
}: {
  projectId: string;
  rule: PricingRuleView | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [pending, start] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const [ruleType, setRuleType] = React.useState<PricingRuleType>(rule?.ruleType ?? "manual");
  const [base, setBase] = React.useState(rule ? String(rule.basePriceUsd) : "");
  const [pct, setPct] = React.useState(rule && rule.escalationPercent ? String(rule.escalationPercent) : "");
  const [freq, setFreq] = React.useState<string>(rule?.escalationFrequency ?? "");
  const [trigger, setTrigger] = React.useState<EscalationStartTrigger>(
    rule?.escalationStartTrigger ?? "sales_start",
  );
  const [startDate, setStartDate] = React.useState(rule?.escalationStartValue ?? "");
  const [ceiling, setCeiling] = React.useState(rule?.ceilingPriceUsd ? String(rule.ceilingPriceUsd) : "");
  const [notes, setNotes] = React.useState(rule?.notes ?? "");

  const freqOptions = FREQUENCIES_BY_TYPE[ruleType];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const input = {
      projectId,
      ruleType,
      basePriceUsd: base,
      escalationPercent: pct,
      escalationFrequency: freq || freqOptions[0] || null,
      escalationStartTrigger: trigger,
      escalationStartValue: startDate || null,
      ceilingPriceUsd: ceiling,
      notes,
    };
    const check = validatePricingRule(input);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    start(async () => {
      const res = await savePricingRuleAction(input);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditing(false);
      router.refresh();
    });
  }

  return (
    <div className="card" style={{ padding: 16, marginBottom: 18 }} data-testid="pricing-rule-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[14px] font-medium mb-1">Unit pricing rule</div>
          {rule ? (
            <p className="text-[13px] text-ink-2">
              <span className="font-medium">{TYPE_LABEL[rule.ruleType]}:</span> {describe(rule)}
            </p>
          ) : (
            <p className="text-[13px] text-ink-2">
              No pricing rule yet — reservations can&apos;t be created for this project until you
              set one. The price is locked from this rule when a unit is reserved.
            </p>
          )}
        </div>
        {canEdit && !editing && (
          <Button type="button" size="sm" variant={rule ? "secondary" : "primary"} onClick={() => setEditing(true)}>
            {rule ? "Edit rule" : "Set pricing rule"}
          </Button>
        )}
      </div>

      {editing && (
        <form onSubmit={submit} className="mt-3">
          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="pr-type">How the price behaves</label>
              <select
                id="pr-type"
                className="input"
                value={ruleType}
                onChange={(e) => {
                  setRuleType(e.target.value as PricingRuleType);
                  setFreq("");
                }}
              >
                {(Object.keys(TYPE_LABEL) as PricingRuleType[]).map((t) => (
                  <option key={t} value={t}>{TYPE_LABEL[t]}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="pr-base">Base price per unit (USD)</label>
              <input
                id="pr-base"
                className="input mono"
                inputMode="decimal"
                value={base}
                onChange={(e) => setBase(e.target.value)}
                placeholder="450000"
                required
              />
            </div>
          </div>

          {ruleType !== "manual" && (
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor="pr-pct">Step (%)</label>
                <input
                  id="pr-pct"
                  className="input mono"
                  inputMode="decimal"
                  value={pct}
                  onChange={(e) => setPct(e.target.value)}
                  placeholder="1.5"
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="pr-freq">Applied</label>
                <select
                  id="pr-freq"
                  className="input"
                  value={freq || freqOptions[0]}
                  onChange={(e) => setFreq(e.target.value)}
                >
                  {freqOptions.map((f) => (
                    <option key={f} value={f}>{FREQ_LABEL[f]}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="pr-ceiling">Ceiling (USD, optional)</label>
                <input
                  id="pr-ceiling"
                  className="input mono"
                  inputMode="decimal"
                  value={ceiling}
                  onChange={(e) => setCeiling(e.target.value)}
                  placeholder="—"
                />
              </div>
            </div>
          )}

          {ruleType === "time_based" && (
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor="pr-trigger">Counting starts from</label>
                <select
                  id="pr-trigger"
                  className="input"
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value as EscalationStartTrigger)}
                >
                  {(Object.keys(TRIGGER_LABEL) as EscalationStartTrigger[]).map((t) => (
                    <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>
                  ))}
                </select>
              </div>
              {trigger === "fixed_date" && (
                <div className="field">
                  <label className="field-label" htmlFor="pr-start">Start date</label>
                  <input
                    id="pr-start"
                    type="date"
                    className="input mono"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="pr-notes">Notes (optional)</label>
            <input
              id="pr-notes"
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              placeholder="e.g. Launch price list, Dec 2026"
            />
          </div>

          <p className="text-[12px] text-ink-3 mt-2">
            Each unit&apos;s location coefficient is applied on top. Changing the rule doesn&apos;t
            touch prices already locked by reservations or contracts.
          </p>

          <div className="flex items-center gap-3 mt-3">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save rule"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
            {error && (
              <span className="text-[12px]" style={{ color: "var(--danger, #b42318)" }} role="alert">
                {error}
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
