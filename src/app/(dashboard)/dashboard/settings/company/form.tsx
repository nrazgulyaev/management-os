"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Problem, Row } from "@/components/finance/finance-form";
import { saveInvoiceSettingsAction } from "@/features/invoice-settings/actions";
import type { InvoiceSettingsField, PartyField } from "@/lib/development/invoice-settings-pure";

type Field = InvoiceSettingsField | PartyField;
const GROUPS: { title: string; note: string; fields: { name: Field; label: string; hint?: string; rows?: number }[] }[] = [
  {
    title: "The company",
    note: "As in the deed and the business licence.",
    fields: [
      { name: "legalName", label: "Legal name", hint: "For example PT Example Bali Management." },
      { name: "address", label: "Registered address", rows: 3 },
      { name: "registrationNumber", label: "NIB, business number" },
      { name: "taxId", label: "NPWP, tax number" },
    ],
  },
  {
    title: "Who signs",
    note: "This person stands on our side of every owner agreement.",
    fields: [
      { name: "signatoryName", label: "Full name" },
      { name: "signatoryTitle", label: "Position", hint: "For example Director." },
      { name: "billingEmail", label: "Company email" },
      { name: "billingPhone", label: "Company phone" },
    ],
  },
  {
    title: "Bank account",
    note: "Owners see it when they top up their balance. Buyers see it on invoices.",
    fields: [
      { name: "bankName", label: "Bank" },
      { name: "bankAccountName", label: "Account name" },
      { name: "bankAccountNumber", label: "Account number" },
      { name: "bankSwift", label: "SWIFT" },
      { name: "paymentNote", label: "Note under the bank details", rows: 2 },
    ],
  },
];

export function CompanyForm({ initial }: { initial: Record<string, string> }) {
  const router = useRouter();
  const [v, setV] = React.useState(initial);
  const [errors, setErrors] = React.useState<Partial<Record<string, string>>>({});
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = React.useTransition();
  return (
    <form
      className="company-form"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await saveInvoiceSettingsAction(v, v).catch(() => ({ ok: false as const, error: "That did not work. Try again.", fieldErrors: undefined }));
          setErrors(res.ok ? {} : (res.fieldErrors ?? {}));
          setSaid(res.ok ? { ok: true, text: "Saved." } : { ok: false, text: res.error });
          if (res.ok) router.refresh();
        });
      }}
    >
      {GROUPS.map((g) => (
        <section key={g.title} className="work-card">
          <div className="head">
            <h2>{g.title}</h2>
            <p>{g.note}</p>
          </div>
          <div className="company-fields">
            {g.fields.map((f) => {
              const props = { name: f.name, value: v[f.name] ?? "", "aria-invalid": errors[f.name] ? true : undefined, onChange: (e: { target: { value: string } }) => setV((old) => ({ ...old, [f.name]: e.target.value })) };
              return (
                <Row key={f.name} label={f.label} hint={errors[f.name] ?? f.hint}>
                  {f.rows ? <textarea rows={f.rows} {...props} /> : <input autoComplete="off" {...props} />}
                </Row>
              );
            })}
          </div>
        </section>
      ))}
      <div className="complex-end">
        {said?.ok && <p role="status">{said.text}</p>}
        <Problem>{said && !said.ok ? said.text : null}</Problem>
        <span />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
