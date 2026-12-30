"use client";

import { ActButton, Choice, FormButton, Row } from "@/components/finance/finance-form";
import { removeStayTaxRuleAction, saveStayTaxRuleAction, saveStayTaxSettingsAction, setStayTaxSwitchAction } from "@/features/stay-tax/actions";
import { BASES, CALCS, GUEST_FIELD_KEYS, GUEST_FIELDS } from "@/features/stay-tax/stay-tax-pure";

export function StayTaxSwitchOn({ today }: { today: string }) {
  return (
    <FormButton
      label="Switch on"
      title="Switch on stay taxes"
      description="Your adviser has to confirm the rules first. Nothing is filled in for you."
      submit="Switch on"
      initial={{ confirmed: false, name: "", date: "" }}
      save={(v) => setStayTaxSwitchAction({ on: true, ...v })}
    >
      {(v, set) => (
        <>
          <Row label="Adviser's name">
            <input required minLength={3} maxLength={120} value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="Confirmed on">
            <input type="date" required max={today} value={v.date} onChange={(e) => set({ date: e.target.value })} />
          </Row>
          <label className="fin-tick wide">
            <input type="checkbox" required checked={v.confirmed} onChange={(e) => set({ confirmed: e.target.checked })} />
            The adviser confirmed which taxes apply to us, their rates and what we must record about guests
          </label>
        </>
      )}
    </FormButton>
  );
}

export function StayTaxSwitchOff() {
  return (
    <ActButton
      label="Switch off"
      sure="Switch off stay taxes and guest registration for the whole company? The taxes you set up are kept."
      act={() => setStayTaxSwitchAction({ on: false })}
    />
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

const EMPTY: RuleFormValues = { name: "", calc: "percent", percent: "", amount: "", currency: "IDR", base: "accommodation", included: "", countChildren: true, validFrom: "", validTo: "", villaIds: [] };

export function StayTaxRuleButton({ rule, villas }: { rule?: RuleFormValues; villas: { id: string; label: string }[] }) {
  return (
    <FormButton
      label={rule ? "Change" : "Add a tax"}
      className={rule ? "btn btn-ghost btn-sm" : "btn btn-primary"}
      title={rule ? `Change ${rule.name}` : "Add a tax"}
      description="Enter it exactly as your adviser told you."
      submit="Save"
      size="lg"
      initial={rule ?? EMPTY}
      save={async (v: RuleFormValues) => (v.included ? saveStayTaxRuleAction({ ...v, included: v.included }) : { ok: false, error: "Say whether the tax is already inside the price." })}
    >
      {(v, set) => (
        <>
          <Row label="Name of the tax">
            <input required minLength={2} maxLength={80} value={v.name} onChange={(e) => set({ name: e.target.value })} />
          </Row>
          <Row label="How it is worked out">
            <select value={v.calc} onChange={(e) => set({ calc: e.target.value as RuleFormValues["calc"] })}>
              {Object.entries(CALCS).map(([k, text]) => (
                <option key={k} value={k}>
                  {text}
                </option>
              ))}
            </select>
          </Row>
          {v.calc === "percent" ? (
            <>
              <Row label="Percent">
                <input required inputMode="decimal" value={v.percent} onChange={(e) => set({ percent: e.target.value })} />
              </Row>
              <Row label="Percent of">
                <select value={v.base} onChange={(e) => set({ base: e.target.value as RuleFormValues["base"] })}>
                  {Object.entries(BASES).map(([k, text]) => (
                    <option key={k} value={k}>
                      {text}
                    </option>
                  ))}
                </select>
              </Row>
            </>
          ) : (
            <>
              <Row label="Amount">
                <input required inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} />
              </Row>
              <Row label="Currency">
                <select value={v.currency} onChange={(e) => set({ currency: e.target.value as RuleFormValues["currency"] })}>
                  <option>IDR</option>
                  <option>USD</option>
                </select>
              </Row>
            </>
          )}
          {(v.calc === "per_person" || v.calc === "per_person_night") && (
            <label className="fin-tick wide">
              <input type="checkbox" checked={v.countChildren} onChange={(e) => set({ countChildren: e.target.checked })} />
              Count children too
            </label>
          )}
          <Choice label="Is it already inside the price of the stay?" name="included" value={v.included} options={{ yes: "Yes, inside the price", no: "No, on top of it" }} onChange={(included) => set({ included })} />
          <Row label="For check-ins from">
            <input type="date" required value={v.validFrom} onChange={(e) => set({ validFrom: e.target.value })} />
          </Row>
          <Row label="Until" hint="Leave empty if there is no end">
            <input type="date" value={v.validTo} onChange={(e) => set({ validTo: e.target.value })} />
          </Row>
          {villas.length > 1 && (
            <fieldset className="fin-villas wide">
              <legend>Only for these villas. Tick none if it is for all</legend>
              {villas.map((villa) => (
                <label key={villa.id} className="fin-tick">
                  <input type="checkbox" checked={v.villaIds.includes(villa.id)} onChange={(e) => set({ villaIds: e.target.checked ? [...v.villaIds, villa.id] : v.villaIds.filter((x) => x !== villa.id) })} />
                  {villa.label}
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
    </FormButton>
  );
}

export function RemoveStayTaxRule({ id, name }: { id: string; name: string }) {
  return <ActButton label="Remove" sure={`Remove "${name}"? It also disappears from the months that have passed. To stop it from a certain day, change its end date instead.`} act={() => removeStayTaxRuleAction({ id })} />;
}

export function StayTaxSettingsButton(saved: { periodBy: "check_in" | "check_out"; requiredFields: string[] }) {
  return (
    <FormButton label="Settings" className="btn btn-secondary" title="Stay tax settings" submit="Save" initial={saved} save={(v) => saveStayTaxSettingsAction(v)}>
      {(v, set) => (
        <>
          <Choice label="A stay belongs to the month of its" name="period" value={v.periodBy} options={{ check_out: "Check-out", check_in: "Check-in" }} onChange={(periodBy) => set({ periodBy })} />
          <fieldset className="fin-villas wide">
            <legend>Guest details you must have, as your adviser said</legend>
            {GUEST_FIELD_KEYS.map((k) => (
              <label key={k} className="fin-tick">
                <input type="checkbox" checked={v.requiredFields.includes(k)} onChange={(e) => set({ requiredFields: e.target.checked ? [...v.requiredFields, k] : v.requiredFields.filter((x) => x !== k) })} />
                {GUEST_FIELDS[k]}
              </label>
            ))}
          </fieldset>
        </>
      )}
    </FormButton>
  );
}
