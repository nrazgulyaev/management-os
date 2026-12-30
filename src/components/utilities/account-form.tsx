"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { createUtilityAccountAction, updateUtilityAccountAction } from "@/features/utilities/actions";
import type { UtilityAccountRow } from "@/features/utilities/services";
import { KINDS } from "@/features/utilities/words";
import { Sheet, type SheetProps } from "./sheet";

const CURRENCIES = ["IDR", "USD", "EUR", "AUD", "SGD"];

export interface PlaceChoice {
  id: string;
  label: string;
}

/** A contract with one company: electricity of one villa, internet of the whole complex. */
export function UtilityAccountForm({ account, villas = [], projects = [], onSuccess, onCancel }: SheetProps & { account?: UtilityAccountRow; villas?: PlaceChoice[]; projects?: PlaceChoice[] }) {
  const router = useRouter();
  const [place, setPlace] = React.useState("");
  const [prepaid, setPrepaid] = React.useState(account?.tokenMeter ?? false);
  const [currency, setCurrency] = React.useState(account?.currency ?? "IDR");
  const [kind, id] = place.split(":");
  const shared = account ? !account.villaId && Boolean(account.projectId) : kind === "project";
  const where: Record<string, string> = account ? { id: account.id } : { villaId: kind === "villa" ? id! : "", projectId: kind === "project" ? id! : "" };
  return (
    <Sheet
      action={async (prev, form) => {
        const res: { ok: boolean; error?: string; accountId?: string } = await (account ? updateUtilityAccountAction(prev, form) : createUtilityAccountAction(prev, form));
        return res;
      }}
      values={{ ...where, tokenMeter: String(prepaid) }}
      save={account ? "Save changes" : "Add the account"}
      onCancel={onCancel}
      onDone={(res) => (onSuccess ? onSuccess() : res.accountId && router.push(`/dashboard/utilities/accounts/${res.accountId}`))}
    >
      {!account && (
        <Field label="Where" required>
          <select required value={place} onChange={(e) => setPlace(e.target.value)} className={selectCls}>
            <option value="" disabled>
              Choose
            </option>
            <optgroup label="One villa">
              {villas.map((v) => (
                <option key={v.id} value={`villa:${v.id}`}>
                  {v.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Shared by a complex">
              {projects.map((p) => (
                <option key={p.id} value={`project:${p.id}`}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>
        </Field>
      )}
      {shared && (
        <Field label="Who uses it" required>
          <select name="serves" defaultValue={account?.serves ?? "common"} className={selectCls}>
            <option value="common">Common areas, the owners share the bills</option>
            <option value="office">Our office, our company pays the bills</option>
          </select>
        </Field>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="What it is for" required>
          <select name="utilityType" required defaultValue={account?.utilityType ?? "electricity"} className={selectCls}>
            {Object.entries(KINDS).map(([key, k]) => (
              <option key={key} value={key}>
                {k.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Company">
          <input name="providerName" maxLength={160} defaultValue={account?.providerName ?? ""} className={inputCls} placeholder="PLN" />
        </Field>
        <Field label="Customer or meter number">
          <input name="accountNumber" maxLength={80} defaultValue={account?.accountNumber ?? ""} className={inputCls} />
        </Field>
        <Field label="Bill comes on day">
          <input type="number" name="billingCycleDay" min={1} max={31} defaultValue={account?.billingCycleDay ?? ""} className={inputCls} placeholder="20" />
        </Field>
        <MoneyInput key={currency} label="Usual cost of a month" name="averageMonthlyCostMinor" currency={currency} defaultValue={account?.averageMonthlyCostMinor} />
        <Field label="Currency">
          <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={selectCls}>
            {[...new Set([currency, ...CURRENCIES])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      <label className="svc-tick">
        <input type="checkbox" checked={prepaid} onChange={(e) => setPrepaid(e.target.checked)} />
        Prepaid meter, we top it up
      </label>
      {prepaid && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <MoneyInput label="Warn us when less is left" name="lowBalanceThresholdMinor" currency={currency} defaultValue={account?.lowBalanceThresholdMinor} />
          <MoneyInput label="Urgent when less is left" name="criticalBalanceThresholdMinor" currency={currency} defaultValue={account?.criticalBalanceThresholdMinor} />
        </div>
      )}
      <Field label="Note for the team">
        <textarea name="notes" rows={2} maxLength={1000} defaultValue={account?.notes ?? ""} className={textareaCls} />
      </Field>
    </Sheet>
  );
}
