"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/admin/form-shell";
import { saveInvoiceSettingsAction } from "@/features/invoice-settings/actions";
import {
  INVOICE_SETTINGS_FIELDS,
  type InvoiceSettings,
  type InvoiceSettingsField,
} from "@/lib/development/invoice-settings-pure";

const META: Record<InvoiceSettingsField, { label: string; hint?: string; rows?: number }> = {
  legalName: { label: "Legal name", hint: "Required to send invoices." },
  address: { label: "Address", rows: 3 },
  taxId: { label: "Tax ID" },
  billingEmail: { label: "Billing email" },
  billingPhone: { label: "Billing phone" },
  bankName: { label: "Bank name", hint: "Bank name, account name and number are required to send invoices." },
  bankAccountName: { label: "Account name" },
  bankAccountNumber: { label: "Account number" },
  bankSwift: { label: "SWIFT / BIC" },
  paymentNote: { label: "Payment note", hint: "Optional. Printed under the bank details.", rows: 2 },
};

export function InvoiceSettingsForm({ initial }: { initial: InvoiceSettings | null }) {
  const router = useRouter();
  const [values, setValues] = React.useState(
    () => Object.fromEntries(INVOICE_SETTINGS_FIELDS.map((f) => [f, initial?.[f] ?? ""])) as Record<InvoiceSettingsField, string>,
  );
  const [errors, setErrors] = React.useState<Partial<Record<InvoiceSettingsField, string>>>({});
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = React.useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setMsg(null);
    start(async () => {
      const r = await saveInvoiceSettingsAction(values);
      if (r.ok) {
        setMsg({ ok: true, text: "Invoice details saved." });
        router.refresh();
      } else {
        setErrors(r.fieldErrors ?? {});
        setMsg({ ok: false, text: r.error });
      }
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 max-w-[640px]">
      {INVOICE_SETTINGS_FIELDS.map((f) => {
        const { label, hint, rows } = META[f];
        const props = {
          name: f,
          className: inputCls,
          value: values[f],
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            setValues((v) => ({ ...v, [f]: e.target.value })),
        };
        return (
          <Field key={f} label={label} hint={hint}>
            {rows ? <textarea rows={rows} {...props} /> : <input autoComplete="off" {...props} />}
            {errors[f] && <p className="text-xs text-danger mt-1">{errors[f]}</p>}
          </Field>
        );
      })}
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? "text-ok" : "text-danger"}`}>{msg.text}</p>
      )}
      <div>
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save invoice details"}</Button>
      </div>
    </form>
  );
}
