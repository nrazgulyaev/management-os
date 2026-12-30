"use client";

import * as React from "react";
import { ActButton, Choice, FormButton, Row } from "@/components/finance/finance-form";
import { addOwnerRuleAction, endOwnerRuleAction, saveOwnerTermsAction, showNpwpAction } from "@/features/owner-taxes/actions";
import { HOLDINGS, ORIGINS, RULE_BASES, TAX_PAYERS, type OwnerTerms } from "@/features/owner-taxes/pure";

const YES_NO = { yes: "Yes", no: "No" } as const;
const answer = (v: boolean | null) => (v === null ? "" : v ? "yes" : "no");

export function OwnerTermsButton({ ownerId, name, terms: t, today, label, className }: { ownerId: string; name: string; terms: OwnerTerms; today: string; label: string; className?: string }) {
  return (
    <FormButton
      label={label}
      className={className}
      size="lg"
      title={name}
      description="How this owner holds the villa and who deals with the tax. Leave a question open until you know the answer."
      submit="Save"
      initial={{
        origin: t.origin ?? ("" as const),
        taxResident: answer(t.taxResident) as "yes" | "no" | "",
        holding: t.holding ?? ("" as const),
        companyName: t.companyName ?? "",
        hasNpwp: answer(t.hasNpwp) as "yes" | "no" | "",
        npwp: "",
        taxPaidBy: t.taxPaidBy ?? ("" as const),
        selfPayConfirmedOn: t.selfPayConfirmedOn ?? "",
        selfPayProof: t.selfPayProof ?? "",
        notes: t.notes ?? "",
        confirmedByName: t.confirmedByName ?? "",
        confirmedOn: t.confirmedOn ?? "",
      }}
      save={(v) => saveOwnerTermsAction({ ownerId, ...v })}
    >
      {(v, set) => (
        <>
          <Choice label="The owner is" name="origin" value={v.origin} options={ORIGINS} onChange={(origin) => set({ origin })} />
          {v.origin === "foreign" && (
            <Choice label="Tax resident of Indonesia (over 183 days within 12 months)" name="resident" value={v.taxResident} options={YES_NO} onChange={(taxResident) => set({ taxResident })} />
          )}
          <Choice label="Holds the villa" name="holding" value={v.holding} options={HOLDINGS} onChange={(holding) => set({ holding })} />
          {v.holding && v.holding !== "personal" && (
            <Row label="Company name" wide>
              <input value={v.companyName} maxLength={160} onChange={(e) => set({ companyName: e.target.value })} />
            </Row>
          )}
          <Choice label={v.holding && v.holding !== "personal" ? "The company has an NPWP (Indonesian tax number)" : "Has an NPWP (Indonesian tax number)"} name="npwp" value={v.hasNpwp} options={YES_NO} onChange={(hasNpwp) => set({ hasNpwp })} />
          {v.hasNpwp === "yes" && (
            <Row label="NPWP" wide hint={t.npwpLast4 ? "Leave empty to keep the stored number. It is stored encrypted." : "15 or 16 digits. It is stored encrypted."}>
              <input value={v.npwp} inputMode="numeric" autoComplete="off" maxLength={40} placeholder={t.npwpLast4 ? `Stored, ends in ${t.npwpLast4}` : ""} onChange={(e) => set({ npwp: e.target.value })} />
            </Row>
          )}
          <Choice label="Tax on the owner's income" name="payer" value={v.taxPaidBy} options={TAX_PAYERS} onChange={(taxPaidBy) => set({ taxPaidBy })} />
          {v.taxPaidBy === "owner" && (
            <>
              <Row label="The owner confirmed it in writing on" hint="Until then the scheme counts as not filled in.">
                <input type="date" value={v.selfPayConfirmedOn} max={today} onChange={(e) => set({ selfPayConfirmedOn: e.target.value })} />
              </Row>
              <Row label="Where it is kept" hint="A contract clause, a letter or an email.">
                <input value={v.selfPayProof} maxLength={300} placeholder="Contract, clause 7.2" onChange={(e) => set({ selfPayProof: e.target.value })} />
              </Row>
            </>
          )}
          <Row label="Notes" wide>
            <textarea value={v.notes} maxLength={2000} onChange={(e) => set({ notes: e.target.value })} />
          </Row>
          <Row label="Confirmed by the tax adviser" hint="Name, once they have checked this scheme.">
            <input value={v.confirmedByName} maxLength={120} onChange={(e) => set({ confirmedByName: e.target.value })} />
          </Row>
          <Row label="Date of the confirmation">
            <input type="date" value={v.confirmedOn} max={today} onChange={(e) => set({ confirmedOn: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function AddRuleButton({ ownerId, name, paidBy, month }: { ownerId: string; name: string; paidBy: "owner" | "company"; month: string }) {
  return (
    <FormButton
      label="Add a tax"
      className="btn btn-secondary"
      title={`Tax for ${name}`}
      description="Use the rate your tax adviser gave you. It is worked out again for every new statement."
      submit="Add tax"
      initial={{ name: "", percent: "", base: "gross" as "gross" | "net", paidBy, fromMonth: month, dueDay: "" }}
      save={(v) => addOwnerRuleAction({ ownerId, ...v, dueDay: v.dueDay === "" ? "" : Number(v.dueDay) })}
    >
      {(v, set) => (
        <>
          <Row label="Tax">
            <input value={v.name} maxLength={80} placeholder="PPh 26" onChange={(e) => set({ name: e.target.value })} required />
          </Row>
          <Row label="Rate, %">
            <input value={v.percent} inputMode="decimal" onChange={(e) => set({ percent: e.target.value })} required />
          </Row>
          <Choice label="Taken from" name="base" value={v.base} options={RULE_BASES} onChange={(base) => set({ base })} />
          <Choice label="Who pays it" name="paidBy" value={v.paidBy} options={TAX_PAYERS} onChange={(p) => set({ paidBy: p })} />
          <Row label="From the month">
            <input type="month" value={v.fromMonth} onChange={(e) => set({ fromMonth: e.target.value })} required />
          </Row>
          <Row label="Pay by day of the next month" hint="For example 15.">
            <input type="number" min={1} max={31} value={v.dueDay} onChange={(e) => set({ dueDay: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export const EndRuleButton = ({ id }: { id: string }) => (
  <ActButton label="Stop" busyLabel="Stopping…" className="fin-link" sure="Stop this tax from this month on? Earlier statements stay as they are." act={() => endOwnerRuleAction(id)} />
);

export function Npwp({ ownerId, last4 }: { ownerId: string; last4: string }) {
  const [full, setFull] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  if (full) return <>{full}</>;
  return (
    <>
      …{last4}{" "}
      <button
        type="button"
        className="fin-link"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const res = await showNpwpAction(ownerId).catch(() => ({ ok: false as const, error: "Try again." }));
            if (res.ok) setFull(res.npwp);
            else setError(res.error);
          })
        }
      >
        {error ?? "Show"}
      </button>
    </>
  );
}
