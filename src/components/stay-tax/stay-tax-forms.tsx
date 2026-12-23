"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/modal";
import { removeStayTaxRuleAction, saveStayTaxRuleAction, saveStayTaxSettingsAction, setStayTaxSwitchAction } from "@/features/stay-tax/actions";
import { BASES, CALCS, GUEST_FIELD_KEYS, GUEST_FIELDS } from "@/features/stay-tax/stay-tax-pure";

const field = "w-full min-h-[44px] rounded-md border border-line-soft bg-surface px-3 text-sm text-ink";
const label = "flex flex-col gap-1";
const tick = "flex items-start gap-2 min-h-[44px] py-2";

function useSave(onDone?: () => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();
  const run = (call: () => Promise<{ ok: true } | { ok: false; error: string }>) =>
    start(async () => {
      setError(null);
      const res = await call().catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
      if (!res.ok) return setError(res.error);
      onDone?.();
      router.refresh();
    });
  return { busy, error, setError, run };
}

const problem = (error: string | null) =>
  error && (
    <p role="alert" className="m-0 text-[13px] text-danger">
      {error}
    </p>
  );

export function StayTaxSwitchOn({ today }: { today: string }) {
  const [confirmed, setConfirmed] = React.useState(false);
  const [name, setName] = React.useState("");
  const [date, setDate] = React.useState("");
  const { busy, error, run } = useSave();
  return (
    <form
      className="flex flex-col gap-3 text-[13px] max-w-[480px]"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setStayTaxSwitchAction({ on: true, confirmed, name, date }));
      }}
    >
      <label className={tick}>
        <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} required />
        Our adviser confirmed which taxes apply to us, their rates and what we must record about guests.
      </label>
      <label className={label}>
        Adviser's name
        <input className={field} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className={label}>
        Date of the confirmation
        <input type="date" className={field} value={date} max={today} onChange={(e) => setDate(e.target.value)} required />
      </label>
      {problem(error)}
      <button type="submit" className="btn btn-primary btn-sm min-h-[44px] self-start" disabled={busy}>
        {busy ? "Switching on…" : "Switch on for the company"}
      </button>
    </form>
  );
}

export function StayTaxSwitchOff() {
  const { busy, error, run } = useSave();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-ghost btn-sm min-h-[44px]" disabled={busy} onClick={() => run(() => setStayTaxSwitchAction({ on: false }))}>
        Switch off
      </button>
      {problem(error)}
    </div>
  );
}

export interface RuleFormValues {
  id?: string;
  name: string;
  calc: keyof typeof CALCS;
  percent: string;
  amount: string;
  currency: "IDR" | "USD" | "";
  base: keyof typeof BASES;
  included: "yes" | "no" | "";
  countChildren: boolean;
  validFrom: string;
  validTo: string;
  villaIds: string[];
}

const EMPTY: RuleFormValues = { name: "", calc: "percent", percent: "", amount: "", currency: "", base: "accommodation", included: "", countChildren: true, validFrom: "", validTo: "", villaIds: [] };

export function StayTaxRuleButton({ rule, villas }: { rule?: RuleFormValues; villas: { id: string; label: string }[] }) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState<RuleFormValues>(rule ?? EMPTY);
  const { busy, error, setError, run } = useSave(() => setOpen(false));
  const set = <K extends keyof RuleFormValues>(k: K, value: RuleFormValues[K]) => setV((old) => ({ ...old, [k]: value }));
  const title = rule ? "Edit tax" : "Add a tax";
  return (
    <>
      <button
        type="button"
        className={`btn btn-sm min-h-[44px] ${rule ? "btn-ghost" : "btn-secondary"}`}
        onClick={() => {
          setV(rule ?? EMPTY);
          setError(null);
          setOpen(true);
        }}
      >
        {rule ? "Edit" : "Add a tax"}
      </button>
      <Modal open={open} onOpenChange={setOpen}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => saveStayTaxRuleAction({ ...v, included: v.included as "yes" | "no" }));
          }}
        >
          <ModalHeader title={title} onClose={() => setOpen(false)} />
          <ModalBody>
            <div className="flex flex-col gap-3 text-[13px] text-ink-2 max-h-[60vh] overflow-y-auto">
              <label className={label}>
                Name, as your adviser calls it
                <input className={field} value={v.name} maxLength={80} onChange={(e) => set("name", e.target.value)} required />
              </label>
              <label className={label}>
                How it is worked out
                <select className={field} value={v.calc} onChange={(e) => set("calc", e.target.value as RuleFormValues["calc"])}>
                  {Object.entries(CALCS).map(([k, text]) => (
                    <option key={k} value={k}>
                      {text}
                    </option>
                  ))}
                </select>
              </label>
              {v.calc === "percent" ? (
                <>
                  <label className={label}>
                    Percent
                    <input className={field} inputMode="decimal" value={v.percent} onChange={(e) => set("percent", e.target.value)} required />
                  </label>
                  <label className={label}>
                    Percent of
                    <select className={field} value={v.base} onChange={(e) => set("base", e.target.value as RuleFormValues["base"])}>
                      {Object.entries(BASES).map(([k, text]) => (
                        <option key={k} value={k}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <label className={label}>
                    Amount
                    <input className={field} inputMode="decimal" value={v.amount} onChange={(e) => set("amount", e.target.value)} required />
                  </label>
                  <label className={label}>
                    Currency
                    <select className={field} value={v.currency} onChange={(e) => set("currency", e.target.value as RuleFormValues["currency"])} required>
                      <option value="">Choose</option>
                      <option value="IDR">IDR</option>
                      <option value="USD">USD</option>
                    </select>
                  </label>
                </div>
              )}
              {(v.calc === "per_person" || v.calc === "per_person_night") && (
                <label className={tick}>
                  <input type="checkbox" className="mt-0.5" checked={v.countChildren} onChange={(e) => set("countChildren", e.target.checked)} />
                  Count children too
                </label>
              )}
              <label className={label}>
                Is it already inside the price?
                <select className={field} value={v.included} onChange={(e) => set("included", e.target.value as RuleFormValues["included"])} required>
                  <option value="">Choose</option>
                  <option value="yes">Yes, inside the price</option>
                  <option value="no">No, on top of the price</option>
                </select>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className={label}>
                  Stays checking in from
                  <input type="date" className={field} value={v.validFrom} onChange={(e) => set("validFrom", e.target.value)} required />
                </label>
                <label className={label}>
                  Until (leave empty if open)
                  <input type="date" className={field} value={v.validTo} onChange={(e) => set("validTo", e.target.value)} />
                </label>
              </div>
              <fieldset className="m-0 p-0 border-0">
                <legend className="p-0">Villas (none ticked = all villas)</legend>
                <div className="max-h-[160px] overflow-y-auto">
                  {villas.map((villa) => (
                    <label key={villa.id} className="flex items-center gap-2 min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={v.villaIds.includes(villa.id)}
                        onChange={(e) => set("villaIds", e.target.checked ? [...v.villaIds, villa.id] : v.villaIds.filter((x) => x !== villa.id))}
                      />
                      {villa.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              {problem(error)}
            </div>
          </ModalBody>
          <ModalFooter>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)} disabled={busy}>
              Close
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "Saving…" : "Save tax"}
            </button>
          </ModalFooter>
        </form>
      </Modal>
    </>
  );
}

export function RemoveStayTaxRule({ id }: { id: string }) {
  const [sure, setSure] = React.useState(false);
  const { busy, error, run } = useSave();
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm min-h-[44px]" disabled={busy} onClick={() => (sure ? run(() => removeStayTaxRuleAction({ id })) : setSure(true))}>
        {sure ? "Remove, also from past months" : "Remove"}
      </button>
      {problem(error)}
    </>
  );
}

export function StayTaxSettingsForm({ periodBy, requiredFields }: { periodBy: "check_in" | "check_out"; requiredFields: string[] }) {
  const [by, setBy] = React.useState(periodBy);
  const [fields, setFields] = React.useState(requiredFields);
  const [saved, setSaved] = React.useState(false);
  const { busy, error, run } = useSave(() => setSaved(true));
  return (
    <form
      className="flex flex-col gap-3 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        run(() => saveStayTaxSettingsAction({ periodBy: by, requiredFields: fields }));
      }}
    >
      <label className={`${label} max-w-[320px]`}>
        A stay belongs to the month of its
        <select className={field} value={by} onChange={(e) => setBy(e.target.value as "check_in" | "check_out")}>
          <option value="check_out">check-out date</option>
          <option value="check_in">check-in date</option>
        </select>
      </label>
      <fieldset className="m-0 p-0 border-0">
        <legend className="p-0">Guest details your adviser says you must have</legend>
        <div className="flex flex-wrap gap-x-4">
          {GUEST_FIELD_KEYS.map((k) => (
            <label key={k} className="flex items-center gap-2 min-h-[44px]">
              <input type="checkbox" checked={fields.includes(k)} onChange={(e) => setFields(e.target.checked ? [...fields, k] : fields.filter((x) => x !== k))} />
              {GUEST_FIELDS[k]}
            </label>
          ))}
        </div>
      </fieldset>
      {problem(error)}
      <div className="flex items-center gap-2">
        <button type="submit" className="btn btn-secondary btn-sm min-h-[44px]" disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
        {saved && <span role="status">Saved</span>}
      </div>
    </form>
  );
}
