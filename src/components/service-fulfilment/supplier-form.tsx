"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Field, FormShell, inputCls, selectCls, textareaCls } from "@/components/admin/form-shell";
import { keyOf } from "@/features/guest-services/key-of";
import { createServiceVendorAction, updateServiceVendorAction } from "@/features/service-fulfilment/actions";
import { CHANNELS, SUPPLIER_KINDS } from "@/features/service-fulfilment/fulfilment-words";
import type { ServiceVendor } from "@/lib/db/schema/service-fulfilment";

const CURRENCIES = ["IDR", "USD", "EUR", "AUD", "SGD"];

/** A supplier: new when `supplier` is empty. The code people never see is made from the name. */
export function SupplierForm({ supplier, onSuccess, onCancel }: { supplier?: ServiceVendor; onSuccess?: () => void; onCancel?: () => void }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const [problem, setProblem] = React.useState<string | null>(null);
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    // Codes are shared by all companies, so the name alone could be taken by a stranger.
    if (supplier) form.set("id", supplier.id);
    else form.set("vendorCode", `${keyOf(String(form.get("displayName")), 30)}-${Date.now().toString(36).slice(-6)}`);
    setProblem(null);
    start(async () => {
      const res = await (supplier ? updateServiceVendorAction(null, form) : createServiceVendorAction(null, form)).catch(() => null);
      if (!res?.ok) return setProblem(res?.error ?? "That did not work. Try again.");
      if (onSuccess) onSuccess();
      else if ("id" in res && res.id) router.push(`/dashboard/service-fulfilment/vendors/${res.id}`);
    });
  };

  return (
    <form onSubmit={submit} className="svc-form">
      <FormShell
        footer={
          <>
            {onCancel && (
              <button type="button" className="btn btn-secondary" onClick={onCancel}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : supplier ? "Save changes" : "Add the supplier"}
            </button>
          </>
        }
      >
        {problem && (
          <p role="alert" className="sheet-note sheet-problem">
            {problem}
          </p>
        )}
        <Field label="Name" required>
          <input name="displayName" required minLength={2} maxLength={120} defaultValue={supplier?.displayName} className={inputCls} placeholder="Wayan Transport" />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="What they do" required>
            <select name="vendorType" defaultValue={supplier?.vendorType ?? "transport"} className={selectCls}>
              {Object.entries(SUPPLIER_KINDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Where they work">
            <input name="serviceArea" maxLength={120} defaultValue={supplier?.serviceArea ?? ""} className={inputCls} placeholder="Canggu and Seminyak" />
          </Field>
        </div>
        <fieldset className="svc-part">
          <legend>How to reach them</legend>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Who to call">
              <input name="contactName" maxLength={120} defaultValue={supplier?.contactName ?? ""} className={inputCls} />
            </Field>
            <Field label="Phone or WhatsApp">
              <input name="contactPhone" type="tel" maxLength={40} defaultValue={supplier?.contactPhone ?? ""} className={inputCls} placeholder="+62 812 0000 0000" />
            </Field>
            <Field label="Email">
              <input name="contactEmail" type="email" maxLength={160} defaultValue={supplier?.contactEmail ?? ""} className={inputCls} />
            </Field>
            <Field label="They answer best by">
              <select name="preferredChannel" defaultValue={supplier?.preferredChannel ?? "whatsapp"} className={selectCls}>
                {Object.entries(CHANNELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>
        <fieldset className="svc-part">
          <legend>Bills</legend>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Company name for bills">
              <input name="legalName" maxLength={160} defaultValue={supplier?.legalName ?? ""} className={inputCls} />
            </Field>
            <Field label="Currency">
              <select name="defaultCurrency" defaultValue={supplier?.defaultCurrency ?? "IDR"} className={selectCls}>
                {[...new Set([supplier?.defaultCurrency ?? "IDR", ...CURRENCIES])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </fieldset>
        <Field label="Notes for the team">
          <textarea name="internalNotes" rows={3} maxLength={2000} defaultValue={supplier?.internalNotes ?? ""} className={textareaCls} />
        </Field>
      </FormShell>
    </form>
  );
}
