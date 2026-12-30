"use client";

import * as React from "react";
import { Field, inputCls, textareaCls } from "@/components/admin/form-shell";
import { MoneyInput } from "@/components/finance/money-input";
import { createVendorInvoiceFromTokenAction } from "@/features/service-fulfilment/actions";

export function VendorInvoiceForm({ token, currency }: { token: string; currency: string }) {
  const [state, dispatch, pending] = React.useActionState(createVendorInvoiceFromTokenAction, null);
  if (state?.ok) {
    return (
      <section className="thanks" role="status">
        <h2>We have your bill</h2>
        <p>{state.invoiceNumber ? `Bill ${state.invoiceNumber} is with us.` : "It is with us."} We check it and pay you after that.</p>
      </section>
    );
  }
  return (
    <form action={dispatch}>
      <input type="hidden" name="token" value={token} />
      <MoneyInput label="Sum" name="amountMinor" currency={currency} required />
      <Field label="Number of the bill" required>
        <input name="invoiceNumber" required maxLength={80} className={inputCls} />
      </Field>
      <div className="two">
        <Field label="Date of the bill">
          <input name="invoiceDate" type="date" className={inputCls} />
        </Field>
        <Field label="Pay by">
          <input name="dueDate" type="date" className={inputCls} />
        </Field>
      </div>
      <Field label="Photo or PDF of the bill" hint="Up to 25 MB">
        <input name="document" type="file" accept="application/pdf,image/*" className={inputCls} />
      </Field>
      <Field label="Bank account or a note">
        <textarea name="notes" rows={3} maxLength={2000} className={textareaCls} />
      </Field>
      {state && !state.ok && (
        <p className="said" data-bad role="alert">
          {state.error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Sending…" : "Send the bill"}
      </button>
    </form>
  );
}
