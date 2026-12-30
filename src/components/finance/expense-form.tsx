"use client";

import * as React from "react";
import Link from "next/link";
import { Field, FormShell, inputCls, selectCls } from "@/components/admin/form-shell";
import { SubmitButton } from "@/components/admin/submit-button";
import { Button } from "@/components/ui/button";
import { MoneyInput } from "@/components/finance/money-input";
import { BEARERS, BEARER_KEYS, EXPENSE_TYPES, type Bearer } from "@/features/expenses/expense-types";
import { createExpenseLineAction } from "@/features/finance/actions";
import { useModalOrRouteForm } from "@/lib/forms/use-modal-or-route-form";
import type { ActionResult } from "@/features/projects/actions";

export interface ExpenseFormProps {
  villas: { id: string; label: string }[];
  projects: { id: string; label: string }[];
  pools: { id: string; label: string }[];
  /** Opened from a pool's page. */
  poolId?: string;
  /** Today in Bali. */
  today: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}

const BEARER_HINT: Record<Bearer, string> = {
  owner: "Goes into this owner's statement.",
  pool: "Split equally between the villas that are in the pool on that day.",
  shared: "Split between the owners of the complex.",
  company: "Lowers our own profit. Owners do not see it.",
};

export function ExpenseForm({ villas, projects, pools, poolId, today, onSuccess, onCancel }: ExpenseFormProps) {
  const { state, submitAction, pending } = useModalOrRouteForm<ActionResult>(createExpenseLineAction, { onSuccess });
  const [currency, setCurrency] = React.useState("IDR");
  const [bearer, setBearer] = React.useState<Bearer>(poolId ? "pool" : "owner");
  const [villa, setVilla] = React.useState("");
  const errs = state && !state.ok ? (state.fieldErrors ?? {}) : {};
  return (
    <form action={submitAction}>
      <FormShell
        footer={
          <>
            {onCancel ? (
              <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
                Cancel
              </Button>
            ) : (
              <Button asChild variant="ghost">
                <Link href="/dashboard/finance/expenses">Cancel</Link>
              </Button>
            )}
            <SubmitButton>Save expense</SubmitButton>
          </>
        }
      >
        {state && !state.ok && (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger-weak/40 px-4 py-2.5 text-sm text-ink">
            {state.error}
          </div>
        )}
        <Field label="What for" required error={errs.description?.[0]}>
          <input name="description" required maxLength={280} className={inputCls} placeholder={poolId ? "Shampoo and soap" : "New pump for the pool"} />
        </Field>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <Field label="Kind of expense" required error={errs.expenseType?.[0]}>
            <select name="expenseType" defaultValue={poolId ? "toiletries" : "maintenance"} className={selectCls}>
              {Object.entries(EXPENSE_TYPES).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Date" required error={errs.expenseDate?.[0]}>
            <input type="date" name="expenseDate" required defaultValue={today} className={inputCls} />
          </Field>
          <MoneyInput label="Amount" name="amountMinor" required currency={currency} error={errs.amountMinor?.[0]} hint="Put a minus in front of a refund." />
          <Field label="Currency" required error={errs.currency?.[0]}>
            <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
              {["IDR", "USD", "EUR", "GBP", "AUD", "SGD"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </Field>
          <Field label="Who pays" required hint={BEARER_HINT[bearer]}>
            <select name="bearer" value={bearer} onChange={(e) => setBearer(e.target.value as Bearer)} className={selectCls}>
              {BEARER_KEYS.filter((k) => k !== "pool" || pools.length > 0).map((k) => (
                <option key={k} value={k}>
                  {BEARERS[k]}
                </option>
              ))}
            </select>
          </Field>
          {bearer === "pool" && (
            <Field label="Pool" required>
              <select name="poolId" defaultValue={poolId ?? (pools.length === 1 ? pools[0]!.id : "")} required className={selectCls}>
                <option value="">Choose a pool</option>
                {pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {(bearer === "owner" || bearer === "company") && (
            <Field label="Villa" required={bearer === "owner"}>
              <select name="villaId" value={villa} onChange={(e) => setVilla(e.target.value)} required={bearer === "owner"} className={selectCls}>
                <option value="">{bearer === "owner" ? "Choose a villa" : "Not for one villa"}</option>
                {villas.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {(bearer === "shared" || (bearer === "company" && !villa)) && (
            <Field label="Complex" required>
              <select name="projectId" defaultValue={projects.length === 1 ? projects[0]!.id : ""} required className={selectCls}>
                <option value="">Choose a complex</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <label className="flex items-center gap-3 text-sm text-ink">
          <input type="checkbox" name="capitalized" value="true" className="h-4 w-4" />A large purchase that is written off over several years
        </label>
      </FormShell>
    </form>
  );
}
